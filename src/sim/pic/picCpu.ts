import type { PicChip } from './chips';
import type { PicProgram } from './picHex';

// Every section, table and figure named below is from the PIC16F87XA datasheet (DS39582B).

// Core registers, at the same address in every bank (Table 2-1).
export const INDF = 0x00;
export const PCL = 0x02;
export const STATUS = 0x03;
export const FSR = 0x04;
export const PCLATH = 0x0a;
export const INTCON = 0x0b;
// OPTION_REG (Register 2-2) sets up Timer0, the watchdog's postscaler, and PORTB's pull-ups and INT edge.
export const OPTION_REG = 0x81;

// STATUS bits (Register 2-1).
const C = 0x01;
const DC = 0x02;
const Z = 0x04;
const PD = 0x08;
const TO = 0x10;
const RP0 = 0x20;
const RP1 = 0x40;
const IRP = 0x80;

// INTCON bits (Register 2-3).
const RBIF = 0x01;
const PEIE = 0x40;
const GIE = 0x80;

/** The program counter is 13 bits (section 2.1). */
const PC_MASK = 0x1fff;
const RESET_VECTOR = 0x0000;
const INTERRUPT_VECTOR = 0x0004;
const STACK_LEVELS = 8;
/** One instruction cycle is four oscillator periods (section 15.0). */
const CLOCKS_PER_CYCLE = 4;
/** What `resolve` gives for INDF reached through INDF, which has no register. */
const NOTHING = -1;
/**
 * `home` holds −2 − address for an unimplemented address: there's no register, so it reads 0 and ignores writes, but
 * hooks on it still see the program's accesses (Enki's debugger listens at unimplemented addresses).
 */
const unimplemented = (address: number) => -2 - address;

function checkAddress(address: number): number {
  if (!Number.isInteger(address) || address < 0 || address > 0x1ff) {
    throw new RangeError(`Data address ${address} is outside 0x000–0x1FF`);
  }
  return address;
}

/** Returns what the program reads from a register, instead of the value in data memory. */
export type PicReadHook = (address: number) => number;
/**
 * Called when the program writes a register, with the value it writes and the value stored before. Return true if
 * the hook has dealt with the value, so it is not stored in data memory.
 */
export type PicWriteHook = (value: number, oldValue: number, address: number) => boolean | void;

/**
 * What a peripheral sees of a PIC's CPU, a PIC16's (PicCpu) or a PIC18's (Pic18Cpu): data memory, the hooks on its
 * registers, the time, and whether the clock the peripherals count is stopped.
 */
export interface PicCore {
  readonly data: Uint8Array;
  readonly readHooks: Record<number, PicReadHook>;
  readonly writeHooks: Record<number, PicWriteHook>;
  /** Oscillator cycles since power-on. */
  readonly cycles: number;
  /** Whether the instruction clock is stopped for the peripherals: during SLEEP, but not in a PIC18's Idle mode. */
  readonly clockStopped: boolean;
}

/**
 * A peripheral attached to the CPU, such as a timer. It sees the program through the CPU's readHooks and writeHooks.
 */
export interface PicPeripheral {
  /**
   * Called after each instruction with the instruction cycles it took. While the CPU sleeps, time goes on one
   * instruction cycle per call, but the instruction clock is stopped (see PicCpu.sleeping).
   */
  tick(cycles: number): void;
  /** Puts the peripheral's registers back to their values after a reset other than power-on (Table 14-6). */
  reset(): void;
}

/**
 * The CPU of a mid-range PIC (PIC16F877A): the 35 instructions, banked and indirect data memory, the 8-level stack,
 * interrupts, SLEEP and the watchdog timer's resets. Peripherals attach through readHooks, writeHooks and
 * `peripherals`, and request an interrupt by setting their flag bit in data memory: the CPU vectors to 0x0004 when
 * that flag's enable bits allow it (Figure 14-10).
 */
export class PicCpu implements PicCore {
  readonly chip: PicChip;
  /** Program memory: 14-bit words. */
  readonly program: Uint16Array;
  /** The configuration word (address 0x2007, Register 14-1). Peripherals apply the bits that concern them. */
  readonly config: number;
  /**
   * Data memory by 9-bit address (bank × 0x80 + register). A register that several addresses reach is stored once, at
   * the address listed in the chip's mirrors: STATUS at 0x03, the common RAM at 0x70–0x7F. PCL lives in `pc`.
   */
  readonly data = new Uint8Array(0x200);
  /** Hooks on peripheral registers, by the address their value is stored at in `data`. */
  readonly readHooks: Record<number, PicReadHook> = {};
  readonly writeHooks: Record<number, PicWriteHook> = {};
  /** Ticked after every instruction, in order. */
  readonly peripherals: PicPeripheral[] = [];
  /** Called by CLRWDT and SLEEP, which clear the watchdog timer (section 14.13). */
  onClearWatchdog: (() => void) | null = null;
  /** The working register. */
  w = 0;
  /** Address of the next instruction. Its low byte is PCL. */
  pc = RESET_VECTOR;
  /** Oscillator cycles since power-on; one instruction cycle is four of them. Time goes on during SLEEP. */
  cycles = 0;
  /** Between SLEEP and waking up, the oscillator is stopped and no instructions run (section 14.14). */
  sleeping = false;
  /** Where each data address is stored in `data`, or below 0 for an unimplemented one (see `unimplemented`). */
  private readonly home = new Int16Array(0x200);
  /** The stack is a circular buffer: a ninth push overwrites the first (section 2.3.2). */
  private readonly stack = new Uint16Array(STACK_LEVELS);
  private stackPointer = 0;
  /** Set when the running instruction writes PCL, which takes it a second cycle. */
  private pcWritten = false;
  /** Whether an interrupt was requested as the last instruction finished, before its cycles ticked the peripherals. */
  private requestedByInstruction = false;
  /** The instruction cycle in which a peripheral last requested an interrupt, while the request stands. */
  private requestedAt: number | null = null;

  constructor(chip: PicChip, program: PicProgram) {
    if (program.words.length !== chip.programWords) {
      throw new RangeError(`Program has ${program.words.length} words; the chip has ${chip.programWords}`);
    }
    this.chip = chip;
    this.program = program.words;
    this.config = program.config;
    this.home.forEach((_, address) => (this.home[address] = address));
    for (const [first, last] of chip.unimplemented) {
      for (let address = first; address <= last; address++) this.home[address] = unimplemented(address);
    }
    // A mirror reaches wherever its target goes, so later mirrors can build on earlier ones.
    for (const [first, last, target] of chip.mirrors) {
      for (let address = first; address <= last; address++) this.home[address] = this.home[target + address - first];
    }
    // Power-on values (Table 2-1); bits it calls unknown start at 0. Peripherals set their own registers.
    this.data[STATUS] = TO | PD;
    this.data[OPTION_REG] = 0xff;
  }

  get clockStopped(): boolean {
    return this.sleeping;
  }

  /** How many return addresses are on the stack, counting round again after 8 as the stack does. */
  get callDepth(): number {
    return this.stackPointer;
  }

  /** What data address `address` holds, without the side effects of a read hook: 0 for an unimplemented one. */
  peek(address: number): number {
    const home = this.home[checkAddress(address)];
    return home < 0 ? 0 : home === PCL ? this.pc & 0xff : this.data[home];
  }

  /** Reads data address `address` (0x000–0x1FF) as an instruction would: through mirrors, INDF and read hooks. */
  read(address: number): number {
    return this.load(this.resolve(checkAddress(address)));
  }

  /** Writes data address `address` (0x000–0x1FF) as MOVWF would: through mirrors, INDF and write hooks. */
  write(address: number, value: number): void {
    this.store(this.resolve(checkAddress(address)), value & 0xff);
  }

  /**
   * Runs one instruction, or answers an interrupt request by calling 0x0004. While asleep, lets one instruction
   * cycle of time pass instead, unless an interrupt wakes the chip.
   */
  step(): void {
    if (this.sleeping) {
      // Any interrupt whose enable bits allow it wakes the chip, whatever GIE says (section 14.14.1).
      if (!this.interruptPending()) {
        this.advance(1);
        return;
      }
      // Waking up takes an instruction cycle before the next instruction runs, and an interrupt is answered as if its
      // flag were set in that cycle, as in MPLAB X. (The datasheet's Figure 14-17 has the oscillator start-up timer's
      // 1024 TOSC there with a crystal, which isn't simulated.)
      this.sleeping = false;
      this.requestedAt = null;
      this.advance(1);
    }
    const requested = this.interruptRequested();
    if (!requested) this.requestedAt = null;
    // An interrupt the last instruction asked for (by setting a flag or GIE) is answered at once (section 14.11).
    if (requested && this.requestedByInstruction) {
      this.callInterrupt(2);
      return;
    }
    const start = this.cycles / CLOCKS_PER_CYCLE;
    const opcode = this.program[this.pc & (this.program.length - 1)];
    // The PC already points past the instruction while it runs, so PCL reads as the next address (as a computed goto
    // with ADDWF PCL expects) and CALL pushes PC + 1.
    this.pc = (this.pc + 1) & PC_MASK;
    this.pcWritten = false;
    const executed = this.execute(opcode);
    // A write to PCL changes the PC, which takes a second cycle (Table 15-2, note 3).
    const cycles = this.pcWritten ? 2 : executed;
    this.requestedByInstruction = this.interruptRequested();
    this.advance(cycles);
    // An interrupt requested by a peripheral or a pin, or one that woke the chip, lets this instruction run first. The
    // instruction at 0004h then runs 4 cycles after the flag was set, or 1 cycle after this instruction, whichever is
    // later (Figure 14-12, measured against MPLAB X). A watchdog reset during this instruction cancels it.
    if (requested && this.requestedByInstruction && this.interruptRequested()) {
      const flagged = this.requestedAt ?? start - 1;
      this.callInterrupt(Math.max(1, flagged + 4 - (start + cycles)));
    }
  }

  /** GIE is cleared, the next instruction's address is pushed, and `cycles` pass before the one at 0004h. */
  private callInterrupt(cycles: number): void {
    this.data[INTCON] &= ~GIE;
    this.push(this.pc);
    this.pc = INTERRUPT_VECTOR;
    this.requestedByInstruction = false;
    this.requestedAt = null;
    this.advance(cycles);
  }

  /**
   * The watchdog timer timed out (section 14.13). It wakes a sleeping chip, which goes on after SLEEP; a running chip
   * resets.
   */
  watchdogTimeout(): void {
    if (this.sleeping) {
      this.sleeping = false;
      this.data[STATUS] &= ~(TO | PD);
      return;
    }
    // Table 14-5: the PC goes to 0 and STATUS to 0000 1uuu. Table 14-6 has the other registers.
    this.pc = RESET_VECTOR;
    this.data[STATUS] = (this.data[STATUS] & (Z | DC | C)) | PD;
    this.data[PCLATH] = 0;
    this.data[INTCON] &= RBIF;
    this.data[OPTION_REG] = 0xff;
    for (const { flags, enables } of this.chip.peripheralInterrupts) {
      this.data[flags] = 0;
      this.data[enables] = 0;
    }
    for (const peripheral of this.peripherals) peripheral.reset();
  }

  /**
   * Lets instruction cycles pass one at a time, ticking the peripherals, and notes the cycle in which one first
   * requests an interrupt.
   */
  private advance(cycles: number): void {
    for (let cycle = 0; cycle < cycles; cycle++) {
      this.cycles += CLOCKS_PER_CYCLE;
      for (const peripheral of this.peripherals) peripheral.tick(1);
      if (this.requestedAt === null && !this.requestedByInstruction && this.interruptRequested()) {
        this.requestedAt = this.cycles / CLOCKS_PER_CYCLE - 1;
      }
    }
  }

  /** Runs one instruction word and returns how many instruction cycles it took. Encodings are from Table 15-2. */
  private execute(opcode: number): number {
    switch (opcode >> 12) {
      case 0b00:
        return this.byteOperation(opcode);
      case 0b01:
        return this.bitOperation(opcode);
      case 0b10: {
        // CALL and GOTO take PC<10:0> from the instruction and PC<12:11> from PCLATH<4:3> (section 2.4).
        if (!(opcode & 0x800)) this.push(this.pc);
        this.pc = ((this.data[PCLATH] & 0x18) << 8) | (opcode & 0x7ff);
        return 2;
      }
      default:
        return this.literalOperation(opcode);
    }
  }

  /** Byte-oriented instructions: 00 oooo dfff ffff, where d = 1 puts the result in f and d = 0 in W. */
  private byteOperation(opcode: number): number {
    const operation = (opcode >> 8) & 0x0f;
    const toFile = (opcode & 0x80) !== 0;
    if (operation === 0x0 && !toFile) return this.control(opcode);
    if (operation === 0x1 && !toFile) {
      this.put(null, 0, Z, Z); // CLRW
      return 1;
    }

    // Every instruction that names a register reads it first, even one that only writes it (section 15.1).
    const address = this.resolve(this.fileAddress(opcode));
    const value = this.load(address);
    const destination = toFile ? address : null;
    switch (operation) {
      case 0x0: // MOVWF
        this.store(address, this.w);
        return 1;
      case 0x1: // CLRF
        this.put(address, 0, Z, Z);
        return 1;
      case 0x2: // SUBWF: f − W
        this.add(destination, value, ~this.w & 0xff, 1);
        return 1;
      case 0x3: // DECF
        this.putWithZ(destination, (value - 1) & 0xff);
        return 1;
      case 0x4: // IORWF
        this.putWithZ(destination, value | this.w);
        return 1;
      case 0x5: // ANDWF
        this.putWithZ(destination, value & this.w);
        return 1;
      case 0x6: // XORWF
        this.putWithZ(destination, value ^ this.w);
        return 1;
      case 0x7: // ADDWF
        this.add(destination, value, this.w, 0);
        return 1;
      case 0x8: // MOVF
        this.putWithZ(destination, value);
        return 1;
      case 0x9: // COMF
        this.putWithZ(destination, ~value & 0xff);
        return 1;
      case 0xa: // INCF
        this.putWithZ(destination, (value + 1) & 0xff);
        return 1;
      case 0xb: {
        // DECFSZ
        const result = (value - 1) & 0xff;
        this.put(destination, result);
        return result === 0 ? this.skip() : 1;
      }
      case 0xc: // RRF: through the carry
        this.put(destination, (value >> 1) | ((this.data[STATUS] & C) << 7), C, value & 1 ? C : 0);
        return 1;
      case 0xd: // RLF: through the carry
        this.put(destination, ((value << 1) & 0xff) | (this.data[STATUS] & C), C, value & 0x80 ? C : 0);
        return 1;
      case 0xe: // SWAPF
        this.put(destination, ((value << 4) & 0xf0) | (value >> 4));
        return 1;
      default: {
        // INCFSZ
        const result = (value + 1) & 0xff;
        this.put(destination, result);
        return result === 0 ? this.skip() : 1;
      }
    }
  }

  /** Instructions without operands: 00 0000 0xxx xxxx. */
  private control(opcode: number): number {
    switch (opcode) {
      case 0x0008: // RETURN
        this.pc = this.pop();
        return 2;
      case 0x0009: // RETFIE
        this.pc = this.pop();
        this.data[INTCON] |= GIE;
        return 2;
      case 0x0063: // SLEEP (section 14.14)
        // With an interrupt already waiting, SLEEP runs as a NOP and leaves the watchdog alone (section 14.14.2).
        if (this.interruptPending()) return 1;
        this.data[STATUS] = (this.data[STATUS] | TO) & ~PD;
        this.onClearWatchdog?.();
        this.sleeping = true;
        return 1;
      case 0x0064: // CLRWDT
        this.data[STATUS] |= TO | PD;
        this.onClearWatchdog?.();
        return 1;
      default:
        // NOP is 00 0000 0xx0 0000. Table 15-2 lists nothing else here (OPTION and TRIS are not to be used), so the
        // rest run as NOP too.
        return 1;
    }
  }

  /** Bit-oriented instructions: 01 oobb bfff ffff. */
  private bitOperation(opcode: number): number {
    const bit = 1 << ((opcode >> 7) & 7);
    const address = this.resolve(this.fileAddress(opcode));
    const value = this.load(address);
    switch ((opcode >> 10) & 3) {
      case 0: // BCF
        this.store(address, value & ~bit);
        return 1;
      case 1: // BSF
        this.store(address, value | bit);
        return 1;
      case 2: // BTFSC
        return value & bit ? 1 : this.skip();
      default: // BTFSS
        return value & bit ? this.skip() : 1;
    }
  }

  /** Literal instructions: 11 oooo kkkk kkkk. */
  private literalOperation(opcode: number): number {
    const literal = opcode & 0xff;
    switch ((opcode >> 8) & 0x0f) {
      case 0x0:
      case 0x1:
      case 0x2:
      case 0x3: // MOVLW: 11 00xx
        this.w = literal;
        return 1;
      case 0x4:
      case 0x5:
      case 0x6:
      case 0x7: // RETLW: 11 01xx
        this.w = literal;
        this.pc = this.pop();
        return 2;
      case 0x8: // IORLW
        this.putWithZ(null, this.w | literal);
        return 1;
      case 0x9: // ANDLW
        this.putWithZ(null, this.w & literal);
        return 1;
      case 0xa: // XORLW
        this.putWithZ(null, this.w ^ literal);
        return 1;
      case 0xb: // Not in Table 15-2: runs as NOP.
        return 1;
      case 0xc:
      case 0xd: // SUBLW: 11 110x, k − W
        this.add(null, literal, ~this.w & 0xff, 1);
        return 1;
      default: // ADDLW: 11 111x
        this.add(null, this.w, literal, 0);
        return 1;
    }
  }

  /**
   * Adds as the ALU does and sets C, DC and Z. Subtraction adds the two's complement of the second operand (Register
   * 2-1), here its complement plus a carry in, so C and DC end up meaning "no borrow".
   */
  private add(destination: number | null, a: number, b: number, carryIn: number): void {
    const sum = a + b + carryIn;
    const flags =
      (sum > 0xff ? C : 0) | ((a & 0x0f) + (b & 0x0f) + carryIn > 0x0f ? DC : 0) | ((sum & 0xff) === 0 ? Z : 0);
    this.put(destination, sum & 0xff, C | DC | Z, flags);
  }

  private putWithZ(destination: number | null, value: number): void {
    this.put(destination, value, Z, value === 0 ? Z : 0);
  }

  /**
   * Stores an instruction's result in the register `destination` was resolved to, or in W if it is null, then sets
   * the STATUS bits in `affected` to those in `flags`.
   */
  private put(destination: number | null, value: number, affected = 0, flags = 0): void {
    if (destination === null) this.w = value;
    else this.store(destination, value, affected !== 0);
    this.data[STATUS] = (this.data[STATUS] & ~affected) | (flags & affected);
  }

  /** Skips the next instruction, which runs as a NOP, so the skip takes two cycles. */
  private skip(): number {
    this.pc = (this.pc + 1) & PC_MASK;
    return 2;
  }

  /** The data address an instruction's 7-bit register field picks in the bank RP1:RP0 selects (section 2.2). */
  private fileAddress(opcode: number): number {
    return ((this.data[STATUS] & (RP1 | RP0)) << 2) | (opcode & 0x7f);
  }

  /**
   * Where data address `address` is stored, below 0 if nowhere. INDF stands for the register at IRP:FSR (section
   * 2.5); INDF reached that way reads 0 and ignores writes.
   */
  private resolve(address: number): number {
    const home = this.home[address];
    if (home !== INDF) return home;
    const indirect = this.home[((this.data[STATUS] & IRP) << 1) | this.data[FSR]];
    return indirect === INDF ? NOTHING : indirect;
  }

  private load(address: number): number {
    if (address < 0) {
      const hook = address === NOTHING ? undefined : this.readHooks[unimplemented(address)];
      return hook ? hook(unimplemented(address)) & 0xff : 0;
    }
    if (address === PCL) return this.pc & 0xff;
    const hook = this.readHooks[address];
    return hook ? hook(address) & 0xff : this.data[address];
  }

  /** Stores `value` at a resolved address. `keepFlags` is for instructions that set Z, DC or C themselves. */
  private store(address: number, value: number, keepFlags = false): void {
    if (address < 0) {
      if (address !== NOTHING) this.writeHooks[unimplemented(address)]?.(value, 0, unimplemented(address));
      return;
    }
    switch (address) {
      case PCL:
        // A write to PCL takes PC<12:8> from PCLATH<4:0> (Figure 2-5): this is how a computed goto jumps.
        this.pc = ((this.data[PCLATH] & 0x1f) << 8) | value;
        this.pcWritten = true;
        return;
      case STATUS: {
        // TO and PD can't be written, and an instruction that sets Z, DC or C can't write those three either
        // (section 2.2.2.1): CLRF STATUS leaves 000u u1uu.
        const kept = TO | PD | (keepFlags ? Z | DC | C : 0);
        value = (value & ~kept) | (this.data[STATUS] & kept);
        break;
      }
      case PCLATH:
        value &= 0x1f; // Its upper 3 bits are unimplemented and read as 0.
        break;
    }
    if (this.writeHooks[address]?.(value, this.data[address], address)) return;
    this.data[address] = value;
  }

  private push(address: number): void {
    this.stack[this.stackPointer] = address;
    this.stackPointer = (this.stackPointer + 1) % STACK_LEVELS;
  }

  private pop(): number {
    this.stackPointer = (this.stackPointer + STACK_LEVELS - 1) % STACK_LEVELS;
    return this.stack[this.stackPointer];
  }

  /** Whether an interrupt flag is set with its enable bits and GIE (Figure 14-10). */
  private interruptRequested(): boolean {
    return (this.data[INTCON] & GIE) !== 0 && this.interruptPending();
  }

  /** Whether an interrupt flag is set with its enable bits, leaving GIE aside: this wakes the chip from SLEEP. */
  private interruptPending(): boolean {
    const intcon = this.data[INTCON];
    // TMR0IE, INTE and RBIE sit three bits above their flags TMR0IF, INTF and RBIF.
    if (intcon & (intcon >> 3) & 0x07) return true;
    for (const { flags, flag, enables, enable } of this.chip.otherInterrupts ?? []) {
      if (this.data[flags] & flag && this.data[enables] & enable) return true;
    }
    if (!(intcon & PEIE)) return false;
    for (const { flags, enables } of this.chip.peripheralInterrupts) {
      if (this.data[flags] & this.data[enables]) return true;
    }
    return false;
  }
}
