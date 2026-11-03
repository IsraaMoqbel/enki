import type { PicCore, PicPeripheral, PicReadHook, PicWriteHook } from '../pic/picCpu';
import type { Pic18Chip } from './chips';
import { CONFIG_ADDRESS, ID_ADDRESS, type Pic18Program } from './pic18Hex';

// Every section, table and register named below is from the PIC18F2455/2550/4455/4550 datasheet (DS39632E).

// Core registers (Table 5-1).
export const TOSU = 0xfff;
export const TOSH = 0xffe;
export const TOSL = 0xffd;
export const STKPTR = 0xffc;
export const PCLATU = 0xffb;
export const PCLATH = 0xffa;
export const PCL = 0xff9;
export const TBLPTRU = 0xff8;
export const TBLPTRH = 0xff7;
export const TBLPTRL = 0xff6;
export const TABLAT = 0xff5;
export const PRODH = 0xff4;
export const PRODL = 0xff3;
export const INTCON = 0xff2;
export const INTCON2 = 0xff1;
export const INTCON3 = 0xff0;
export const FSR0L = 0xfe9;
export const WREG = 0xfe8;
export const FSR1L = 0xfe1;
export const BSR = 0xfe0;
export const FSR2L = 0xfd9;
export const STATUS = 0xfd8;
export const WDTCON = 0xfd1;
export const RCON = 0xfd0;
export const OSCCON = 0xfd3;

// STATUS bits (Register 5-2).
const C = 0x01;
const DC = 0x02;
const Z = 0x04;
const OV = 0x08;
const N = 0x10;
const ALL_FLAGS = C | DC | Z | OV | N;

// INTCON bits (Register 9-1). With RCON's IPEN clear, GIEH is GIE and GIEL is PEIE.
const RBIF = 0x01;
const INT0IF = 0x02;
const TMR0IF = 0x04;
const GIEL = 0x40;
const GIEH = 0x80;

// RCON bits (Register 4-1). RI, TO and PD are active low.
const IPEN = 0x80;
const SBOREN = 0x40;
const RI = 0x10;
const TO = 0x08;
const PD = 0x04;
const POR = 0x02;
const BOR = 0x01;

// STKPTR bits (Register 5-1).
const STKFUL = 0x80;
const STKUNF = 0x40;
const SP = 0x1f;

/** OSCCON's IDLEN (Register 2-2): SLEEP enters Idle mode, where the peripherals keep their clock. */
const IDLEN = 0x80;
/**
 * CONFIG4L (Register 25-7): STVREN resets the chip when the stack overflows or underflows;
 * XINST turns on the extended instruction set.
 */
const CONFIG4L = 6;
const STVREN = 0x01;
const XINST = 0x40;

/** The program counter holds 21-bit byte addresses, and is always even (section 5.1.1). */
const PC_MASK = 0x1ffffe;
/** TBLPTR is 22 bits, to reach the ID locations, configuration bytes and device ID (section 6.2.2). */
const TBLPTR_MASK = 0x3fffff;
const RESET_VECTOR = 0x0000;
const HIGH_VECTOR = 0x0008;
const LOW_VECTOR = 0x0018;
const STACK_LEVELS = 31;
const DEVICE_ID_ADDRESS = 0x3ffffe;
/** One instruction cycle is four oscillator periods (section 5.2). */
const CLOCKS_PER_CYCLE = 4;
/** What `resolve` gives for an INDF register reached through an FSR, which has no register. */
const NOTHING = -1;

// The indirect registers of each FSR (section 5.4.3), by their distance from PLUSWn, which is two above FSRnL.
const PLUSW = 0;
const PREINC = 1;
const POSTDEC = 2;
const POSTINC = 3;
/** For each indirect register's address: the FSRnL it uses, and how. */
const INDIRECT = new Map<number, [fsr: number, mode: number]>(
  [FSR0L, FSR1L, FSR2L].flatMap((fsr) =>
    [0, 1, 2, 3, 4].map((mode): [number, [number, number]] => [fsr + 2 + mode, [fsr, mode]]),
  ),
);

function checkAddress(address: number): number {
  if (!Number.isInteger(address) || address < 0 || address > 0xfff) {
    throw new RangeError(`Data address ${address} is outside 0x000–0xFFF`);
  }
  return address;
}

/** Z and N for an 8-bit result. */
function zeroAndNegative(value: number): number {
  return (value === 0 ? Z : 0) | (value & 0x80 ? N : 0);
}

/** Whether `word` starts a two-word instruction: MOVFF (1100), or CALL, LFSR and GOTO (1110 11xx). */
function isTwoWord(word: number): boolean {
  return word >> 12 === 0xc || word >> 10 === 0b111011;
}

/**
 * The CPU of a PIC18 (PIC18F4550): the 75 instructions of the standard set, the access bank and BSR, three FSRs
 * with their indirect registers, the 31-level return stack with its overflow and underflow resets, table reads,
 * the 8 × 8 multiplier, the fast register stack, and high- and low-priority interrupts. Peripherals attach through
 * readHooks, writeHooks and `peripherals`, and request an interrupt by setting their flag bit in data memory.
 *
 * The extended instruction set isn't simulated: a program that turns on XINST is refused.
 */
export class Pic18Cpu implements PicCore {
  readonly chip: Pic18Chip;
  /** Program memory, a byte per address. */
  readonly program: Uint8Array;
  /** The configuration bytes (0x300000–0x30000D). Peripherals apply the bits that concern them. */
  readonly config: Uint8Array;
  readonly ids: Uint8Array;
  /** Data memory, by 12-bit address. PCL and TOSU:TOSH:TOSL live in `pc` and the stack. */
  readonly data = new Uint8Array(0x1000);
  /** Hooks on peripheral registers, by address. */
  readonly readHooks: Record<number, PicReadHook> = {};
  readonly writeHooks: Record<number, PicWriteHook> = {};
  /** Ticked after every instruction, in order. */
  readonly peripherals: PicPeripheral[] = [];
  /** Called by CLRWDT and SLEEP, which clear the watchdog timer (section 25.2). */
  onClearWatchdog: (() => void) | null = null;
  /** Byte address of the next instruction. Its low byte is PCL. */
  pc = RESET_VECTOR;
  /** Oscillator cycles since power-on; one instruction cycle is four of them. Time goes on during SLEEP. */
  cycles = 0;
  /** Between SLEEP and waking up, no instructions run (section 3.0). */
  sleeping = false;
  /** Whether SLEEP entered Idle mode (OSCCON's IDLEN), where the peripherals keep running. */
  idle = false;
  /** 1 for each data address that has a register. */
  private readonly implemented = new Uint8Array(0x1000).fill(1);
  /** The return stack: levels 1 to 31. Level 0, where the stack pointer starts, has no storage (section 5.1.3). */
  private readonly stack = new Uint32Array(STACK_LEVELS + 1);
  /** The fast register stack: W, STATUS and BSR, saved by interrupts and CALL FAST (section 5.1.4). */
  private shadow = { w: 0, status: 0, bsr: 0 };
  /** Set when the running instruction writes PCL, which takes it a second cycle. */
  private pcWritten = false;
  /** Whether an interrupt was requested as the last instruction finished, before its cycles ticked the peripherals. */
  private requestedByInstruction = false;
  /** The instruction cycle in which a peripheral last requested an interrupt, while the request stands. */
  private requestedAt: number | null = null;

  constructor(chip: Pic18Chip, program: Pic18Program) {
    if (program.bytes.length !== chip.programBytes) {
      throw new RangeError(`Program has ${program.bytes.length} bytes; the chip has ${chip.programBytes}`);
    }
    if (program.config[CONFIG4L] & XINST) {
      throw new RangeError('Enki doesn’t simulate the extended instruction set: turn XINST off');
    }
    this.chip = chip;
    this.program = program.bytes;
    this.config = program.config;
    this.ids = program.ids;
    for (const [first, last] of chip.unimplemented) this.implemented.fill(0, first, last + 1);
    // Power-on values (Table 4-4); bits it calls unknown start at 0. Peripherals set their own registers.
    this.data[RCON] = SBOREN | RI | TO | PD;
    this.data[OSCCON] = 0x40;
    this.resetCoreRegisters();
  }

  /** The working register, which is also the special register WREG. */
  get w(): number {
    return this.data[WREG];
  }

  set w(value: number) {
    this.data[WREG] = value & 0xff;
  }

  /** In Sleep the peripherals' clock stops too; in Idle mode it runs on. */
  get clockStopped(): boolean {
    return this.sleeping && !this.idle;
  }

  /** How many return addresses are on the stack. */
  get callDepth(): number {
    return this.data[STKPTR] & SP;
  }

  /** The return addresses on the stack, from the first pushed. */
  get returnStack(): number[] {
    return [...this.stack.subarray(1, (this.data[STKPTR] & SP) + 1)];
  }

  /** What data address `address` holds, without the side effects of a read hook or of reading PCL. */
  peek(address: number): number {
    checkAddress(address);
    if (!this.implemented[address]) return 0;
    if (address === PCL) return this.pc & 0xff;
    if (address >= TOSL) return this.topOfStack(address);
    return this.data[address];
  }

  /** Reads data address `address` (0x000–0xFFF) as an instruction would: through the FSRs and read hooks. */
  read(address: number): number {
    return this.load(this.resolve(checkAddress(address)));
  }

  /** Writes data address `address` (0x000–0xFFF) as MOVWF would: through the FSRs and write hooks. */
  write(address: number, value: number): void {
    this.store(this.resolve(checkAddress(address)), value & 0xff);
  }

  /** The byte a table read (TBLRD) at `address` gets. Addresses with nothing there read as 0. */
  tableRead(address: number): number {
    if (address < this.program.length) return this.program[address];
    if (address >= ID_ADDRESS && address < ID_ADDRESS + this.ids.length) return this.ids[address - ID_ADDRESS];
    if (address >= CONFIG_ADDRESS && address < CONFIG_ADDRESS + this.config.length) {
      // Configuration bytes the chip doesn't have read as 0xFF, as in MPLAB X: the datasheet doesn't say.
      const index = address - CONFIG_ADDRESS;
      return this.chip.configBits[index] ? this.config[index] : 0xff;
    }
    if (address === DEVICE_ID_ADDRESS) return this.chip.deviceId & 0xff;
    if (address === DEVICE_ID_ADDRESS + 1) return this.chip.deviceId >> 8;
    return 0;
  }

  /**
   * Runs one instruction, or answers an interrupt request by calling its vector. While asleep, lets one instruction
   * cycle of time pass instead, unless an interrupt wakes the chip.
   */
  step(): void {
    if (this.sleeping) {
      // Any interrupt whose enable bits allow it wakes the chip, whatever GIE says (section 3.5).
      if (!this.interruptPending()) {
        this.advance(1);
        return;
      }
      this.sleeping = false;
      this.idle = false;
    }
    const requested = this.interruptVector();
    if (requested === null) this.requestedAt = null;
    // An interrupt the last instruction asked for (by setting a flag or GIE) is answered at once.
    if (requested !== null && this.requestedByInstruction) {
      this.callInterrupt(requested, 2);
      return;
    }
    const start = this.cycles / CLOCKS_PER_CYCLE;
    this.pcWritten = false;
    const opcode = this.fetch();
    const executed = this.execute(opcode);
    // A write to PCL changes the PC, which takes a second cycle (Table 26-2, note 2).
    const cycles = this.pcWritten ? 2 : executed;
    // MOVFF writes in its second cycle, so an interrupt it asks for waits, as a peripheral's does, for the next
    // instruction (measured against MPLAB X). One already waiting doesn't wait longer.
    const movff = opcode >> 12 === 0xc;
    this.requestedByInstruction = (requested !== null || !movff) && this.interruptVector() !== null;
    this.advance(cycles);
    // An interrupt requested by a peripheral or a pin, or one that woke the chip, lets this instruction run first. The
    // instruction at the vector then runs 4 cycles after the flag was set, or 1 cycle after this instruction,
    // whichever is later. A reset during this instruction cancels it.
    const vector = this.interruptVector();
    if (requested !== null && this.requestedByInstruction && vector !== null) {
      const flagged = this.requestedAt ?? start - 1;
      this.callInterrupt(vector, Math.max(1, flagged + 4 - (start + cycles)));
    }
  }

  /**
   * The watchdog timer timed out (section 25.2). It wakes a sleeping chip, which goes on after SLEEP; a running chip
   * resets.
   */
  watchdogTimeout(): void {
    if (this.sleeping) {
      this.sleeping = false;
      this.idle = false;
      this.data[RCON] &= ~(TO | PD);
      return;
    }
    this.reset('watchdog');
  }

  /** GIEH (or GIEL for a low-priority interrupt) is cleared, W, STATUS and BSR saved, and the vector called. */
  private callInterrupt(vector: number, cycles: number): void {
    this.requestedByInstruction = false;
    this.requestedAt = null;
    if (this.push(this.pc)) {
      this.data[INTCON] &= ~(vector === LOW_VECTOR ? GIEL : GIEH);
      this.saveShadow();
      this.pc = vector;
    }
    this.advance(cycles);
  }

  /**
   * A reset other than power-on: the RESET instruction, the watchdog timer, or the stack overflowing or underflowing
   * with STVREN set. Registers take the values Table 4-4 gives for these resets; the peripherals reset themselves.
   */
  private reset(cause: 'instruction' | 'watchdog' | 'stack'): void {
    this.pc = RESET_VECTOR;
    this.sleeping = false;
    this.idle = false;
    // RCON records why (Table 4-3); IPEN goes back to 0.
    this.data[RCON] = (this.data[RCON] & (RI | TO | PD | POR | BOR)) | SBOREN;
    if (cause === 'instruction') this.data[RCON] &= ~RI;
    if (cause === 'watchdog') this.data[RCON] &= ~TO;
    this.data[OSCCON] = 0x40;
    this.resetCoreRegisters();
    for (const peripheral of this.peripherals) peripheral.reset();
  }

  /** Core registers whose values are the same after every reset (Table 4-4). STKFUL and STKUNF stay. */
  private resetCoreRegisters(): void {
    this.data[STKPTR] &= STKFUL | STKUNF;
    for (const register of [PCLATU, PCLATH, TBLPTRU, TBLPTRH, TBLPTRL, TABLAT, BSR, WDTCON]) this.data[register] = 0;
    // FSR2H is cleared too, as Microchip's device file has it, though FSR0H and FSR1H keep their values.
    this.data[FSR2L + 1] = 0;
    this.data[INTCON] &= RBIF;
    this.data[INTCON2] = 0xf5;
    this.data[INTCON3] = 0xc0;
    for (const { flags, enables, priorities } of this.chip.peripheralInterrupts) {
      this.data[flags] = 0;
      this.data[enables] = 0;
      this.data[priorities] = 0xff;
    }
  }

  /**
   * Lets instruction cycles pass one at a time, ticking the peripherals, and notes the cycle in which one first
   * requests an interrupt.
   */
  private advance(cycles: number): void {
    for (let cycle = 0; cycle < cycles; cycle++) {
      this.cycles += CLOCKS_PER_CYCLE;
      for (const peripheral of this.peripherals) peripheral.tick(1);
      if (this.requestedAt === null && !this.requestedByInstruction && this.interruptVector() !== null) {
        this.requestedAt = this.cycles / CLOCKS_PER_CYCLE - 1;
      }
    }
  }

  /** The instruction word at the PC, moving the PC on past it. Past the end of program memory, words read as 0. */
  private fetch(): number {
    const address = this.pc;
    this.pc = (address + 2) & PC_MASK;
    return this.wordAt(address);
  }

  private wordAt(address: number): number {
    return address < this.program.length ? this.program[address] | (this.program[address + 1] << 8) : 0;
  }

  /** Runs one instruction and returns how many instruction cycles it took. Encodings are from Table 26-2. */
  private execute(opcode: number): number {
    switch (opcode >> 12) {
      case 0x0:
        return this.literalOperation(opcode);
      case 0x1:
      case 0x2:
      case 0x3:
      case 0x4:
      case 0x5:
        return this.byteOperation(opcode);
      case 0x6:
        return this.registerOperation(opcode);
      case 0x7:
      case 0x8:
      case 0x9:
      case 0xa:
      case 0xb:
        return this.bitOperation(opcode);
      case 0xc: {
        // MOVFF: 12-bit source and destination addresses, without the access bank or BSR.
        const destination = this.fetch() & 0xfff;
        const value = this.load(this.resolve(opcode & 0xfff));
        this.store(this.resolve(destination), value);
        return 2;
      }
      case 0xd: {
        // BRA and RCALL: an 11-bit signed offset in words, from the next instruction.
        if (opcode & 0x800 && !this.push(this.pc)) return 2;
        this.pc = (this.pc + (((opcode & 0x7ff) << 21) >> 20)) & PC_MASK;
        return 2;
      }
      case 0xe:
        return this.branchOrCall(opcode);
      default:
        // 1111: the second word of a two-word instruction, which runs as NOP when reached on its own.
        return 1;
    }
  }

  /** 0000 xxxx: control instructions, MOVLB, MULWF, DECF, and instructions with an 8-bit literal. */
  private literalOperation(opcode: number): number {
    const literal = opcode & 0xff;
    const w = this.data[WREG];
    switch ((opcode >> 8) & 0x0f) {
      case 0x0:
        return this.control(opcode);
      case 0x1: // MOVLB
        this.data[BSR] = literal & 0x0f;
        return 1;
      case 0x2:
      case 0x3: // MULWF
        this.multiply(this.load(this.resolve(this.fileAddress(opcode))));
        return 1;
      case 0x4:
      case 0x5:
      case 0x6:
      case 0x7: // DECF
        return this.byteOperation(opcode);
      case 0x8: // SUBLW: k − W
        this.add(null, literal, ~w & 0xff, 1);
        return 1;
      case 0x9: // IORLW
        this.putWithZN(null, w | literal);
        return 1;
      case 0xa: // XORLW
        this.putWithZN(null, w ^ literal);
        return 1;
      case 0xb: // ANDLW
        this.putWithZN(null, w & literal);
        return 1;
      case 0xc: {
        // RETLW
        const address = this.pop();
        if (address === null) return 2;
        this.data[WREG] = literal;
        this.pc = address;
        return 2;
      }
      case 0xd: // MULLW
        this.multiply(literal);
        return 1;
      case 0xe: // MOVLW
        this.data[WREG] = literal;
        return 1;
      default: // ADDLW
        this.add(null, w, literal, 0);
        return 1;
    }
  }

  /** 0000 0000 xxxx xxxx: instructions without operands, or with only the s bit. */
  private control(opcode: number): number {
    switch (opcode & 0xff) {
      case 0x03: // SLEEP (section 3.0)
        // With an interrupt already waiting, SLEEP runs as a NOP and leaves the watchdog alone.
        if (this.interruptPending()) return 1;
        this.data[RCON] = (this.data[RCON] | TO) & ~PD;
        this.onClearWatchdog?.();
        this.sleeping = true;
        this.idle = (this.data[OSCCON] & IDLEN) !== 0;
        return 1;
      case 0x04: // CLRWDT
        this.data[RCON] |= TO | PD;
        this.onClearWatchdog?.();
        return 1;
      case 0x05: // PUSH: the next instruction's address
        this.push(this.pc);
        return 1;
      case 0x06: // POP: the top of the stack is thrown away
        this.pop();
        return 1;
      case 0x07: // DAW
        this.decimalAdjust();
        return 1;
      case 0x08:
      case 0x09:
      case 0x0a:
      case 0x0b:
      case 0x0c:
      case 0x0d:
      case 0x0e:
      case 0x0f:
        return this.table(opcode);
      case 0x10:
      case 0x11: {
        // RETFIE: sets GIEH if a high-priority interrupt (or any, without priorities) cleared it, GIEL otherwise
        const address = this.pop();
        if (address === null) return 2;
        this.pc = address;
        if (opcode & 1) this.restoreShadow();
        const intcon = this.data[INTCON];
        const priorities = (this.data[RCON] & IPEN) !== 0;
        this.data[INTCON] = intcon | (!priorities || !(intcon & GIEH) ? GIEH : GIEL);
        return 2;
      }
      case 0x12:
      case 0x13: {
        // RETURN
        const address = this.pop();
        if (address === null) return 2;
        this.pc = address;
        if (opcode & 1) this.restoreShadow();
        return 2;
      }
      case 0xff: // RESET
        this.reset('instruction');
        return 1;
      default:
        // NOP is 0000 0000 0000 0000. Table 26-2 lists nothing else here but CALLW (0x0014), of the extended set, so
        // the rest run as NOP too.
        return 1;
    }
  }

  /** Byte-oriented instructions with a destination: oooo ooda ffff ffff, where d = 1 puts the result in f, 0 in W. */
  private byteOperation(opcode: number): number {
    // Every instruction that names a register reads it first, even one that only writes it.
    const address = this.resolve(this.fileAddress(opcode));
    const value = this.load(address);
    const destination = opcode & 0x200 ? address : null;
    const w = this.data[WREG];
    const carry = this.data[STATUS] & C;
    switch (opcode >> 10) {
      case 0b000001: // DECF
        this.add(destination, value, 0xff, 0);
        return 1;
      case 0b000100: // IORWF
        this.putWithZN(destination, value | w);
        return 1;
      case 0b000101: // ANDWF
        this.putWithZN(destination, value & w);
        return 1;
      case 0b000110: // XORWF
        this.putWithZN(destination, value ^ w);
        return 1;
      case 0b000111: // COMF
        this.putWithZN(destination, ~value & 0xff);
        return 1;
      case 0b001000: // ADDWFC
        this.add(destination, value, w, carry);
        return 1;
      case 0b001001: // ADDWF
        this.add(destination, value, w, 0);
        return 1;
      case 0b001010: // INCF
        this.add(destination, value, 1, 0);
        return 1;
      case 0b001011: {
        // DECFSZ
        const result = (value - 1) & 0xff;
        this.put(destination, result);
        return result === 0 ? this.skip() : 1;
      }
      case 0b001100: {
        // RRCF: through the carry
        const result = (value >> 1) | (carry << 7);
        this.put(destination, result, C | Z | N, (value & 1 ? C : 0) | zeroAndNegative(result));
        return 1;
      }
      case 0b001101: {
        // RLCF: through the carry
        const result = ((value << 1) & 0xff) | carry;
        this.put(destination, result, C | Z | N, (value & 0x80 ? C : 0) | zeroAndNegative(result));
        return 1;
      }
      case 0b001110: // SWAPF
        this.put(destination, ((value << 4) & 0xf0) | (value >> 4));
        return 1;
      case 0b001111: {
        // INCFSZ
        const result = (value + 1) & 0xff;
        this.put(destination, result);
        return result === 0 ? this.skip() : 1;
      }
      case 0b010000: // RRNCF
        this.putWithZN(destination, (value >> 1) | ((value & 1) << 7));
        return 1;
      case 0b010001: // RLNCF
        this.putWithZN(destination, ((value << 1) & 0xff) | (value >> 7));
        return 1;
      case 0b010010: {
        // INFSNZ
        const result = (value + 1) & 0xff;
        this.put(destination, result);
        return result !== 0 ? this.skip() : 1;
      }
      case 0b010011: {
        // DCFSNZ
        const result = (value - 1) & 0xff;
        this.put(destination, result);
        return result !== 0 ? this.skip() : 1;
      }
      case 0b010100: // MOVF
        this.putWithZN(destination, value);
        return 1;
      case 0b010101: // SUBFWB: W − f − borrow
        this.add(destination, w, ~value & 0xff, carry);
        return 1;
      case 0b010110: // SUBWFB: f − W − borrow
        this.add(destination, value, ~w & 0xff, carry);
        return 1;
      default: // SUBWF: f − W
        this.add(destination, value, ~w & 0xff, 1);
        return 1;
    }
  }

  /** Byte-oriented instructions without a destination: 0110 ooo a ffff ffff. */
  private registerOperation(opcode: number): number {
    const address = this.resolve(this.fileAddress(opcode));
    const operation = (opcode >> 9) & 7;
    // SETF, CLRF and MOVWF only write. They don't read the register first: in 16-bit mode a read of TMR0L or TMR1L
    // loads TMR0H or TMR1H with the high byte, which would spoil the high byte a write of TMR0L or TMR1L takes from
    // them (sections 11.4 and 12.2).
    if (operation === 4) {
      // SETF
      this.store(address, 0xff);
      return 1;
    }
    if (operation === 5) {
      // CLRF
      this.put(address, 0, Z, Z);
      return 1;
    }
    if (operation === 7) {
      // MOVWF
      this.store(address, this.data[WREG]);
      return 1;
    }
    const value = this.load(address);
    const w = this.data[WREG];
    switch (operation) {
      case 0: // CPFSLT
        return value < w ? this.skip() : 1;
      case 1: // CPFSEQ
        return value === w ? this.skip() : 1;
      case 2: // CPFSGT
        return value > w ? this.skip() : 1;
      case 3: // TSTFSZ
        return value === 0 ? this.skip() : 1;
      default: // NEGF: 0 − f
        this.add(address, 0, ~value & 0xff, 1);
        return 1;
    }
  }

  /** Bit-oriented instructions: oooo bbba ffff ffff. */
  private bitOperation(opcode: number): number {
    const bit = 1 << ((opcode >> 9) & 7);
    const address = this.resolve(this.fileAddress(opcode));
    const value = this.load(address);
    switch (opcode >> 12) {
      case 0x7: // BTG
        this.store(address, value ^ bit);
        return 1;
      case 0x8: // BSF
        this.store(address, value | bit);
        return 1;
      case 0x9: // BCF
        this.store(address, value & ~bit);
        return 1;
      case 0xa: // BTFSS
        return value & bit ? this.skip() : 1;
      default: // BTFSC
        return value & bit ? 1 : this.skip();
    }
  }

  /** 1110 xxxx: conditional branches, CALL, LFSR and GOTO. */
  private branchOrCall(opcode: number): number {
    const operation = (opcode >> 8) & 0x0f;
    if (operation < 8) {
      // BZ, BNZ, BC, BNC, BOV, BNOV, BN, BNN: an 8-bit signed offset in words, from the next instruction.
      const set = (this.data[STATUS] & [Z, C, OV, N][operation >> 1]) !== 0;
      if (set === ((operation & 1) !== 0)) return 1;
      this.pc = (this.pc + (((opcode & 0xff) << 24) >> 23)) & PC_MASK;
      return 2;
    }
    switch (operation) {
      case 0xc:
      case 0xd: {
        // CALL, with s (bit 8) saving W, STATUS and BSR in the fast register stack
        const target = this.longAddress(opcode, this.fetch());
        if (opcode & 0x100) this.saveShadow();
        if (this.push(this.pc)) this.pc = target;
        return 2;
      }
      case 0xe: {
        // LFSR: a 12-bit literal into FSR0, FSR1 or FSR2
        const second = this.fetch();
        const fsr = [FSR0L, FSR1L, FSR2L][(opcode >> 4) & 3];
        if (fsr !== undefined) {
          this.data[fsr] = second & 0xff;
          this.data[fsr + 1] = opcode & 0x0f;
        }
        return 2;
      }
      case 0xf: // GOTO
        this.pc = this.longAddress(opcode, this.fetch());
        return 2;
      default:
        // 1110 10xx: the extended instruction set (ADDFSR, SUBFSR, PUSHL, MOVSF, MOVSS), which XINST turns off.
        return 1;
    }
  }

  /** The byte address a GOTO or CALL goes to: word address bits 7–0 in its first word, 19–8 in its second. */
  private longAddress(first: number, second: number): number {
    return ((second & 0xfff) << 9) | ((first & 0xff) << 1);
  }

  /** TBLRD and TBLWT: 0000 0000 0000 1wmm, where mm is *, *+, *− or +*. */
  private table(opcode: number): number {
    let pointer = (this.data[TBLPTRU] << 16) | (this.data[TBLPTRH] << 8) | this.data[TBLPTRL];
    const mode = opcode & 3;
    if (mode === 3) pointer = (pointer + 1) & TBLPTR_MASK;
    // TBLWT only moves TBLPTR on: writing program memory isn't simulated.
    if (!(opcode & 4)) this.data[TABLAT] = this.tableRead(pointer);
    if (mode === 1) pointer = (pointer + 1) & TBLPTR_MASK;
    if (mode === 2) pointer = (pointer - 1) & TBLPTR_MASK;
    this.data[TBLPTRU] = pointer >> 16;
    this.data[TBLPTRH] = (pointer >> 8) & 0xff;
    this.data[TBLPTRL] = pointer & 0xff;
    return 2;
  }

  /** PRODH:PRODL = W × the operand, unsigned (section 8.0). No flags change. */
  private multiply(operand: number): void {
    const product = this.data[WREG] * operand;
    this.data[PRODH] = product >> 8;
    this.data[PRODL] = product & 0xff;
  }

  /**
   * DAW: corrects W after adding two packed BCD numbers. Each digit over 9, or that carried (DC, C), gets 6 more; C is
   * set by a carry out of the tens, and stays set if it was.
   */
  private decimalAdjust(): void {
    const status = this.data[STATUS];
    let result = this.data[WREG];
    if ((result & 0x0f) > 9 || status & DC) result += 0x06;
    if (result >> 4 > 9 || status & C) result += 0x60;
    this.data[WREG] = result & 0xff;
    this.data[STATUS] = status | (result > 0xff ? C : 0);
  }

  /**
   * Adds as the ALU does and sets C, DC, Z, OV and N. Subtraction adds the two's complement of the second operand,
   * here its complement plus a carry in, so C and DC end up meaning "no borrow".
   */
  private add(destination: number | null, a: number, b: number, carryIn: number): void {
    const sum = a + b + carryIn;
    const result = sum & 0xff;
    const flags =
      (sum > 0xff ? C : 0) |
      ((a & 0x0f) + (b & 0x0f) + carryIn > 0x0f ? DC : 0) |
      ((a ^ result) & (b ^ result) & 0x80 ? OV : 0) |
      zeroAndNegative(result);
    this.put(destination, result, ALL_FLAGS, flags);
  }

  private putWithZN(destination: number | null, value: number): void {
    this.put(destination, value, Z | N, zeroAndNegative(value));
  }

  /**
   * Stores an instruction's result in the register `destination` was resolved to, or in W if it is null, then sets
   * the STATUS bits in `affected` to those in `flags`.
   */
  private put(destination: number | null, value: number, affected = 0, flags = 0): void {
    if (destination === null) this.data[WREG] = value;
    else this.store(destination, value, affected !== 0);
    this.data[STATUS] = (this.data[STATUS] & ~affected) | (flags & affected);
  }

  /** Skips the next instruction, both words of a two-word one, which run as NOPs: 2 cycles, or 3. */
  private skip(): number {
    const twoWords = isTwoWord(this.wordAt(this.pc));
    this.pc = (this.pc + (twoWords ? 4 : 2)) & PC_MASK;
    return twoWords ? 3 : 2;
  }

  /**
   * The data address an instruction's 8-bit register field picks: with a = 0, the access bank (the first bytes of
   * bank 0 and the special registers at the top of bank 15); with a = 1, the bank BSR selects (section 5.3).
   */
  private fileAddress(opcode: number): number {
    const register = opcode & 0xff;
    if (opcode & 0x100) return (this.data[BSR] << 8) | register;
    return register < this.chip.accessSplit ? register : 0xf00 | register;
  }

  /**
   * Where data address `address` is, below 0 if nowhere. An indirect register stands for the register its FSR points
   * at, and moves the FSR on as it says (section 5.4.3). An INDF register reached that way reads 0 and ignores writes.
   */
  private resolve(address: number): number {
    const indirect = INDIRECT.get(address);
    if (!indirect) return address;
    const [fsr, mode] = indirect;
    const pointer = ((this.data[fsr + 1] & 0x0f) << 8) | this.data[fsr];
    let target = pointer;
    let next = pointer;
    if (mode === PLUSW) target = pointer + ((this.data[WREG] << 24) >> 24);
    else if (mode === PREINC) target = next = pointer + 1;
    else if (mode === POSTDEC) next = pointer - 1;
    else if (mode === POSTINC) next = pointer + 1;
    this.data[fsr] = next & 0xff;
    this.data[fsr + 1] = (next >> 8) & 0x0f;
    target &= 0xfff;
    return INDIRECT.has(target) ? NOTHING : target;
  }

  private load(address: number): number {
    if (address < 0) return 0;
    const hook = this.readHooks[address];
    if (!this.implemented[address]) return hook ? hook(address) & 0xff : 0;
    switch (address) {
      case PCL:
        // Reading PCL also loads PCLATH and PCLATU with the rest of the PC (section 5.1.1).
        this.data[PCLATH] = (this.pc >> 8) & 0xff;
        this.data[PCLATU] = this.pc >> 16;
        return this.pc & 0xff;
      case TOSL:
      case TOSH:
      case TOSU:
        return this.topOfStack(address);
    }
    return hook ? hook(address) & 0xff : this.data[address];
  }

  /** Stores `value` at a resolved address. `keepFlags` is for instructions that set the STATUS flags themselves. */
  private store(address: number, value: number, keepFlags = false): void {
    if (address < 0) return;
    if (!this.implemented[address]) {
      this.writeHooks[address]?.(value, 0, address);
      return;
    }
    switch (address) {
      case PCL:
        // A write to PCL takes the rest of the PC from PCLATU and PCLATH: this is how a computed goto jumps.
        this.pc = (this.data[PCLATU] << 16) | (this.data[PCLATH] << 8) | (value & 0xfe);
        this.pcWritten = true;
        return;
      case TOSL:
      case TOSH:
      case TOSU: {
        const level = this.data[STKPTR] & SP;
        const shift = (address - TOSL) * 8;
        if (level) this.stack[level] = ((this.stack[level] & ~(0xff << shift)) | (value << shift)) & 0x1fffff;
        return;
      }
      case STKPTR:
        // STKFUL and STKUNF can only be cleared.
        value = (value & ~(STKFUL | STKUNF)) | (value & this.data[STKPTR] & (STKFUL | STKUNF));
        break;
      case STATUS:
        // An instruction that sets the flags can't also write them: CLRF STATUS leaves ---u u1uu (Register 5-2).
        if (keepFlags) value = this.data[STATUS];
        break;
      case RCON:
        value = (value & ~(TO | PD)) | (this.data[RCON] & (TO | PD)); // TO and PD can only be read.
        break;
    }
    const bits = this.chip.implementedBits[address];
    if (bits !== undefined) value &= bits;
    if (this.writeHooks[address]?.(value, this.data[address], address)) return;
    this.data[address] = value;
  }

  private topOfStack(address: number): number {
    const value = this.stack[this.data[STKPTR] & SP];
    return (value >> ((address - TOSL) * 8)) & 0xff;
  }

  /**
   * Pushes a return address, and says whether the instruction goes on. The 31st push sets STKFUL; with STVREN set it
   * then resets the chip, and without it later pushes are lost (section 5.1.3.4).
   */
  private push(address: number): boolean {
    const level = this.data[STKPTR] & SP;
    if (level < STACK_LEVELS) {
      this.stack[level + 1] = address;
      this.data[STKPTR] = (this.data[STKPTR] & ~SP) | (level + 1);
      if (level + 1 < STACK_LEVELS) return true;
    }
    this.data[STKPTR] |= STKFUL;
    if (!(this.config[CONFIG4L] & STVREN)) return true;
    this.reset('stack');
    return false;
  }

  /**
   * Pops a return address, or null if popping the empty stack reset the chip. Without STVREN, that gives 0 and sets
   * STKUNF (section 5.1.3.4).
   */
  private pop(): number | null {
    const level = this.data[STKPTR] & SP;
    if (level > 0) {
      this.data[STKPTR] = (this.data[STKPTR] & ~SP) | (level - 1);
      return this.stack[level] & PC_MASK;
    }
    this.data[STKPTR] |= STKUNF;
    if (!(this.config[CONFIG4L] & STVREN)) return 0;
    this.reset('stack');
    return null;
  }

  private saveShadow(): void {
    this.shadow = { w: this.data[WREG], status: this.data[STATUS], bsr: this.data[BSR] };
  }

  private restoreShadow(): void {
    this.data[WREG] = this.shadow.w;
    this.data[STATUS] = this.shadow.status;
    this.data[BSR] = this.shadow.bsr;
  }

  /**
   * The interrupt sources whose flag and enable bits are set (section 9.0): those in INTCON and INTCON3, those of the
   * peripherals, and of all of them, those with high and low priority.
   */
  private requests(): { core: number; peripheral: number; high: number; low: number } {
    const intcon = this.data[INTCON];
    const intcon3 = this.data[INTCON3];
    // TMR0IE, INT0IE and RBIE sit three bits above their flags, as INT2IE and INT1IE do in INTCON3.
    const inIntcon = intcon & (intcon >> 3) & 0x07;
    const inIntcon3 = intcon3 & (intcon3 >> 3) & 0x03;
    // TMR0IP and RBIP sit at their flags' bits in INTCON2, and INT2IP and INT1IP six bits above theirs. INT0 is always
    // high priority.
    const intconHigh = (this.data[INTCON2] & (TMR0IF | RBIF)) | INT0IF;
    const intcon3High = intcon3 >> 6;
    let peripheral = 0;
    let high = (inIntcon & intconHigh) | (inIntcon3 & intcon3High);
    let low = (inIntcon & ~intconHigh) | (inIntcon3 & ~intcon3High);
    for (const { flags, enables, priorities } of this.chip.peripheralInterrupts) {
      const active = this.data[flags] & this.data[enables];
      peripheral |= active;
      high |= active & this.data[priorities];
      low |= active & ~this.data[priorities];
    }
    return { core: inIntcon | inIntcon3, peripheral, high, low };
  }

  /**
   * The vector of the interrupt the CPU answers now, or null. Without priorities (IPEN clear), every interrupt goes to
   * 0x0008 when GIE allows it, and a peripheral's also needs PEIE. With them, GIEH allows the high-priority ones,
   * which go to 0x0008, and GIEH with GIEL the low-priority ones, which go to 0x0018.
   */
  private interruptVector(): number | null {
    const intcon = this.data[INTCON];
    if (!(intcon & GIEH)) return null;
    const requests = this.requests();
    if (!(this.data[RCON] & IPEN)) {
      return requests.core || (intcon & GIEL && requests.peripheral) ? HIGH_VECTOR : null;
    }
    if (requests.high) return HIGH_VECTOR;
    return intcon & GIEL && requests.low ? LOW_VECTOR : null;
  }

  /** Whether an interrupt flag is set with its enable bits, leaving GIE aside: this wakes the chip from SLEEP. */
  private interruptPending(): boolean {
    const requests = this.requests();
    if (this.data[RCON] & IPEN) return (requests.high | requests.low) !== 0;
    return requests.core !== 0 || (this.data[INTCON] & GIEL && requests.peripheral) !== 0;
  }
}
