import type { PicCore, PicPeripheral } from './picCpu';

// Section 3.0 of the PIC16F87XA datasheet (DS39582B), section 3.0 of the PIC16F84A's (DS35007) and section 7.0 of the
// PIC18F4550's (DS39632E), with what the datasheets leave open as the simulator in MPLAB X does it.

// EECON1 bits.
const RD = 0x01;
const WR = 0x02;
const WREN = 0x04;
const WRERR = 0x08;
/** EEPGD and, on a PIC18, CFGS: RD and WR reach program memory or the configuration bytes instead. */
const OTHER_MEMORY = 0xc0;
/** One instruction cycle, in oscillator cycles. */
const CYCLE = 4;
/** What an erased byte of EEPROM reads. */
export const ERASED = 0xff;

/** Where a chip's data EEPROM is. */
export interface EepromConfig {
  /** Bytes of EEPROM. EEADR can name more: those read as 0, and writes to them are lost. */
  bytes: number;
  /** The addresses of EECON1, EECON2, EEDATA and EEADR. */
  eecon1: number;
  eecon2: number;
  eedata: number;
  eeadr: number;
  /** The bits EECON1 has. */
  bits: number;
  /** The register and bit of EEIF, which a finished write sets. */
  flags: number;
  flag: number;
  /** How long a write takes: as in MPLAB X, within the datasheet's range for each chip. */
  writeSeconds: number;
  /**
   * Whether setting RD reads while WR is set, as the PIC18F4550 does in MPLAB X. On the PIC16s RD stays set instead,
   * without reading. The datasheets don't say.
   */
  readsWhileWr: boolean;
}

/** A data EEPROM of `bytes` as it comes: every byte erased. */
export function erasedEeprom(bytes: number): Uint8Array {
  return new Uint8Array(bytes).fill(ERASED);
}

/**
 * The data EEPROM. Setting EECON1's RD copies the byte at EEADR to EEDATA at once. Setting WR writes EEDATA to EEADR,
 * which takes `writeSeconds`, after which WR is clear and EEIF set; EEADR and EEDATA are taken as WR is set, and the
 * program runs on meanwhile. The write starts only with WREN set, and only if 55h and then AAh were written to EECON2
 * in the instruction cycles just before, as `movlw 55h, movwf EECON2, movlw AAh, movwf EECON2, bsf EECON1, WR` does.
 * The datasheets don't say what WR does otherwise; as in MPLAB X, it's set and stays set, as the write it waits for
 * never starts. Software can set RD and WR but not clear them. A reset during a write stops it, and sets WRERR.
 *
 * `memory` holds the bytes, so whoever passes it keeps them for the next time the program runs. With EEPGD (or CFGS)
 * set, RD and WR are set and stay set, as reading and writing program memory isn't simulated.
 */
export class DataEeprom implements PicPeripheral {
  readonly memory: Uint8Array;
  private readonly cpu: PicCore;
  private readonly config: EepromConfig;
  private readonly writeCycles: number;
  /** Oscillator cycles left in the write under way, and its address and byte. */
  private remaining = 0;
  private address = 0;
  private value = 0;
  /** When 55h, and AAh straight after it, were last written to EECON2, in oscillator cycles. */
  private wrote55 = -Infinity;
  private wroteAa = -Infinity;

  constructor(cpu: PicCore, clockHz: number, config: EepromConfig, memory = erasedEeprom(config.bytes)) {
    if (memory.length !== config.bytes) throw new RangeError(`The chip has ${config.bytes} bytes of EEPROM`);
    this.cpu = cpu;
    this.config = config;
    this.memory = memory;
    this.writeCycles = Math.round(config.writeSeconds * clockHz);
    cpu.writeHooks[config.eecon1] = (value, old) => {
      cpu.data[config.eecon1] = this.control(value & config.bits, old);
      return true;
    };
    // EECON2 isn't a register: it reads as 0.
    cpu.writeHooks[config.eecon2] = (value) => {
      if (value === 0x55) this.wrote55 = cpu.cycles;
      else if (value === 0xaa && cpu.cycles === this.wrote55 + 2 * CYCLE) this.wroteAa = cpu.cycles;
      return true;
    };
    cpu.data[config.eecon1] = 0;
  }

  tick(cycles: number): void {
    if (this.remaining <= 0) return;
    // Writing goes on in SLEEP, and EEIF can wake the chip.
    this.remaining -= cycles * CYCLE;
    if (this.remaining > 0) return;
    const { data } = this.cpu;
    if (this.address < this.memory.length) this.memory[this.address] = this.value;
    data[this.config.eecon1] &= ~WR;
    data[this.config.flags] |= this.config.flag;
  }

  reset(): void {
    const { data } = this.cpu;
    const { eecon1, flags, flag } = this.config;
    if (this.remaining > 0) data[eecon1] |= WRERR;
    this.remaining = 0;
    // EEPGD and WRERR keep their values; on the PIC16F84A, EEIF in EECON1 is cleared with the rest.
    data[eecon1] &= ~(RD | WR | WREN | (flags === eecon1 ? flag : 0));
  }

  /** What EECON1 holds after the program writes `value` to it, having held `old`. */
  private control(value: number, old: number): number {
    const { data } = this.cpu;
    const { eedata, eeadr } = this.config;
    const set = value & ~old;
    let next = (value & ~(RD | WR)) | (old & (RD | WR));
    // The datasheets say WR can't be set without WREN. (MPLAB X sets it, and it stays set.)
    if (set & WR && value & WREN) {
      next |= WR;
      const unlocked = this.cpu.cycles === this.wroteAa + CYCLE;
      if (unlocked && !(value & OTHER_MEMORY)) {
        this.address = data[eeadr];
        this.value = data[eedata];
        this.remaining = this.writeCycles;
      }
    }
    if (set & RD) {
      if ((next & WR && !this.config.readsWhileWr) || value & OTHER_MEMORY) next |= RD;
      else data[eedata] = data[eeadr] < this.memory.length ? this.memory[data[eeadr]] : 0;
    }
    return next;
  }
}
