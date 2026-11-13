import type { CPU } from 'avr8js';
import { ERASED, erasedEeprom } from '../eeprom';

// avr8js doesn't export the type of its interrupts.
type AVRInterruptConfig = Parameters<CPU['queueInterrupt']>[0];

// The data EEPROM of the ATmega328P, ATmega2560, ATmega32U4 and ATtiny85, which work alike: the EEPROM sections of
// their datasheets. avr8js has one (AVREEPROM), but an erase and write takes it 3.6 ms rather than 3.4, at 16 MHz only;
// EE READY stays pending while a write is under way, so an interrupt that writes a byte each time loses all but the
// first; it reads, and EEAR changes, during a write; and EEAR keeps bits the chip hasn't got. So Enki has its own, as
// for the PICs (pic/eeprom.ts), which firmware/eeprom-check checks. MPLAB X's simulator can't: on an ATmega328P there,
// EEPE stays set and nothing is written.

/** Where a chip's data EEPROM is. */
export interface AvrEepromConfig {
  /** Bytes of EEPROM, a power of two. EEAR has the bits that address them; the rest read 0. */
  bytes: number;
  /** Data addresses of EECR, EEDR, EEARL and EEARH. */
  EECR: number;
  EEDR: number;
  EEARL: number;
  EEARH: number;
  /** The EE READY interrupt's address, as avr8js counts it. */
  readyInterrupt: number;
}

// EECR bits.
const EERE = 1 << 0;
const EEPE = 1 << 1;
const EEMPE = 1 << 2;
const EERIE = 1 << 3;
const EEPM = 3 << 4;
/** Clock cycles after EEMPE is set in which setting EEPE starts a write, and after which EEMPE clears. */
const ARMED_CYCLES = 4;
/** Clock cycles the CPU halts for as a read starts, and as a write does. */
const READ_HALT = 4;
const WRITE_HALT = 2;
/** The modes EEPM chooses: erase and write in one, erase only and write only. The fourth is reserved. */
const ERASE_AND_WRITE = 0;
const ERASE_ONLY = 1;
const WRITE_ONLY = 2;
/** How long a write takes in each mode, timed by the chip's own RC oscillator, whatever its clock. */
const WRITE_SECONDS = [3.4e-3, 1.8e-3, 1.8e-3];

/**
 * The data EEPROM. Setting EECR's EERE copies the byte at EEAR to EEDR, and the CPU halts for 4 cycles. Setting EEPE
 * writes EEDR to EEAR, as EEPM says, while the program runs on: in 3.4 ms an erase and write, which leaves EEDR there;
 * in 1.8 ms an erase only, which leaves 0xFF, or a write only, which clears the bits EEDR has clear. EEPE starts a
 * write only in the 4 cycles after an earlier write to EECR set EEMPE, as `sbi EECR, EEMPE; sbi EECR, EEPE` does; it
 * stays set until the write ends. While it's set, EERE, EEAR and EEPM can't change. EE READY interrupts while EEPE is
 * clear and EERIE set.
 *
 * `memory` holds the bytes, so whoever passes it keeps them for the next time the program runs.
 */
export class AvrEeprom {
  readonly memory: Uint8Array;
  private readonly cpu: CPU;
  private readonly config: AvrEepromConfig;
  private readonly clockHz: number;
  private readonly ready: AVRInterruptConfig;
  /** The clock cycle up to which setting EEPE starts a write. */
  private armedUntil = -Infinity;

  constructor(cpu: CPU, clockHz: number, config: AvrEepromConfig, memory = erasedEeprom(config.bytes)) {
    if (memory.length !== config.bytes) throw new RangeError(`The chip has ${config.bytes} bytes of EEPROM`);
    this.cpu = cpu;
    this.clockHz = clockHz;
    this.config = config;
    this.memory = memory;
    const { EECR, EEARL, EEARH } = config;
    // EEPE is EE READY's flag, set (inverseFlag) while it isn't ready; the interrupt goes on while it's clear (constant).
    this.ready = {
      address: config.readyInterrupt,
      flagRegister: EECR,
      flagMask: EEPE,
      enableRegister: EECR,
      enableMask: EERIE,
      constant: true,
      inverseFlag: true,
    };
    cpu.writeHooks[EECR] = (value) => {
      this.control(value);
      return true;
    };
    const highBits = (config.bytes - 1) >> 8;
    cpu.writeHooks[EEARL] = () => this.writing;
    cpu.writeHooks[EEARH] = (value) => {
      if (!this.writing) cpu.data[EEARH] = value & highBits;
      return true;
    };
  }

  private get writing(): boolean {
    return (this.cpu.data[this.config.EECR] & EEPE) !== 0;
  }

  private get address(): number {
    const { data } = this.cpu;
    return ((data[this.config.EEARH] << 8) | data[this.config.EEARL]) & (this.config.bytes - 1);
  }

  /** The program writes `value` to EECR. */
  private control(value: number): void {
    const { cpu, config } = this;
    const { data } = cpu;
    const old = data[config.EECR];
    const writing = this.writing;
    // EEPE is set only by starting a write, and EEMPE by the program, which can't clear either.
    let next = (old & (EEPE | EEMPE)) | (value & EERIE) | ((writing ? old : value) & EEPM);
    // Armed by an earlier write: with EEMPE and EEPE set at once, no write starts.
    const armed = cpu.cycles < this.armedUntil;
    if (value & EEMPE && !(old & EEMPE)) {
      next |= EEMPE;
      this.armedUntil = cpu.cycles + ARMED_CYCLES;
      cpu.addClockEvent(() => (data[config.EECR] &= ~EEMPE), ARMED_CYCLES);
    }
    const mode = (next & EEPM) >> 4;
    const start = (value & EEPE) !== 0 && !writing && armed && mode !== 3;
    if (start) next |= EEPE;
    data[config.EECR] = next;
    cpu.updateInterruptEnable(this.ready, next);
    if (start) {
      cpu.clearInterrupt(this.ready, false);
      const [address, byte] = [this.address, data[config.EEDR]];
      cpu.addClockEvent(() => this.finish(address, byte, mode), Math.round(WRITE_SECONDS[mode] * this.clockHz));
      cpu.cycles += WRITE_HALT;
    } else if (value & EERE && !writing) {
      data[config.EEDR] = this.memory[this.address];
      cpu.cycles += READ_HALT;
    }
  }

  private finish(address: number, byte: number, mode: number): void {
    const { memory } = this;
    if (mode === ERASE_AND_WRITE) memory[address] = byte;
    else if (mode === ERASE_ONLY) memory[address] = ERASED;
    else if (mode === WRITE_ONLY) memory[address] &= byte;
    // Clears EEPE, and interrupts if EERIE is set.
    this.cpu.setInterruptFlag(this.ready);
  }
}
