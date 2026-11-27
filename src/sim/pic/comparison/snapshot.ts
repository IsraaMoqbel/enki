import { PIC16F877A } from '../chips';
import { PicBoard } from '../picBoard';
import { writePicHex } from '../picHex';
import { assemble } from '../testAssembler';
import { COMPARISON_PROGRAMS, type ComparisonProgram } from './programs';
import { runWithStimulus, stimulusScl, type Stimulus } from './stimulus';

/**
 * The configuration word the programs run with (Register 14-1 of the datasheet): HS oscillator, and the watchdog
 * timer, brown-out reset and low-voltage programming off.
 */
export const CONFIG_WORD = 0x3f3a;

function addresses(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

const REGISTER_NAMES: Record<number, string> = {
  0x01: 'TMR0',
  0x03: 'STATUS',
  0x04: 'FSR',
  0x05: 'PORTA',
  0x06: 'PORTB',
  0x07: 'PORTC',
  0x08: 'PORTD',
  0x09: 'PORTE',
  0x0a: 'PCLATH',
  0x0b: 'INTCON',
  0x0c: 'PIR1',
  0x0d: 'PIR2',
  0x0e: 'TMR1L',
  0x0f: 'TMR1H',
  0x10: 'T1CON',
  0x11: 'TMR2',
  0x12: 'T2CON',
  0x15: 'CCPR1L',
  0x16: 'CCPR1H',
  0x17: 'CCP1CON',
  0x1b: 'CCPR2L',
  0x1c: 'CCPR2H',
  0x1d: 'CCP2CON',
  0x1e: 'ADRESH',
  0x1f: 'ADCON0',
  0x81: 'OPTION_REG',
  0x85: 'TRISA',
  0x86: 'TRISB',
  0x87: 'TRISC',
  0x88: 'TRISD',
  0x89: 'TRISE',
  0x8c: 'PIE1',
  0x8d: 'PIE2',
  0x92: 'PR2',
  0x9c: 'CMCON',
  0x9d: 'CVRCON',
  0x9e: 'ADRESL',
  0x9f: 'ADCON1',
  0x10c: 'EEDATA',
  0x10d: 'EEADR',
  0x18c: 'EECON1',
  0x7f: 'W (saved at 0x7F)',
};

/**
 * The data addresses compared when a program ends: the core, interrupt, port, timer, CCP, A/D, comparator and EEPROM
 * registers, and every general purpose register in the 4 banks (common RAM once).
 */
export const COMPARED_ADDRESSES = [
  ...Object.keys(REGISTER_NAMES)
    .map(Number)
    .filter((address) => address < 0x20 || address >= 0x80),
  ...addresses(0x20, 0x7f),
  ...addresses(0xa0, 0xef),
  ...addresses(0x110, 0x16f),
  ...addresses(0x190, 0x1ef),
];

/** How a program ended. */
export interface PicSnapshot {
  /** Instruction cycles from reset until the program reached `done`. */
  cycles: number;
  /** The value at each of COMPARED_ADDRESSES, as two hex digits. */
  memory: string;
}

/** What `npm run pic-comparison` records from MPLAB X, in a family's `recording`. */
export interface MplabRecording {
  /** Which MPLAB X ran the programs. */
  mplab: string;
  programs: Record<string, PicSnapshot & { fingerprint: string }>;
}

export function assembleProgram(program: ComparisonProgram): { words: Uint16Array; done: number } {
  const { words, labels } = assemble(program.source);
  if (labels.done === undefined) throw new Error(`${program.name} has no done label`);
  return { words, done: labels.done };
}

/** Runs a program on Enki's simulator, with its peripherals, until it reaches `done`. */
export function runOnEnki(program: ComparisonProgram, limit = 100_000): PicSnapshot {
  const { words, done } = assembleProgram(program);
  // MPLAB X takes an instruction cycle as 1 µs, which matters to EEPROM writes, stimulus times, and the watchdog,
  // which CONFIG_WORD turns off.
  const board = new PicBoard({ chip: PIC16F877A, clockHz: 4_000_000 }, { words, config: CONFIG_WORD });
  // MPLAB X's simulator has nothing on RX.
  board.unplugSerial();
  runWithStimulus(board, program.stimulus ?? [], done, limit, program.name);
  const { cpu } = board;
  return {
    cycles: cpu.cycles / 4,
    memory: COMPARED_ADDRESSES.map((address) => cpu.read(address).toString(16).padStart(2, '0')).join(''),
  };
}

/** What differs between how a program ended in MPLAB X and in Enki, one line per difference. */
export function differences(mplab: PicSnapshot, enki: PicSnapshot): string[] {
  return differencesAt(COMPARED_ADDRESSES, REGISTER_NAMES, mplab, enki);
}

/** What differs between two snapshots of the data `addresses`, naming the registers among them by `names`. */
export function differencesAt(
  addresses: number[],
  names: Record<number, string>,
  mplab: PicSnapshot,
  enki: PicSnapshot,
): string[] {
  const found: string[] = [];
  if (mplab.cycles !== enki.cycles) found.push(`cycles: MPLAB X ${mplab.cycles}, Enki ${enki.cycles}`);
  addresses.forEach((address, index) => {
    const [inMplab, inEnki] = [mplab, enki].map((snapshot) => snapshot.memory.slice(index * 2, index * 2 + 2));
    if (inMplab === inEnki) return;
    const name = names[address] ?? `0x${address.toString(16).padStart(3, '0')}`;
    found.push(`${name}: MPLAB X 0x${inMplab}, Enki 0x${inEnki}`);
  });
  return found;
}

/**
 * A program's fingerprint, with its stimulus, if it has one: changing either means MPLAB X must run it again.
 */
export function fingerprintWith(words: Uint16Array, stimulus: Stimulus | undefined): string {
  if (!stimulus) return fingerprint(words);
  const text = JSON.stringify(stimulus);
  return fingerprint(Uint16Array.from([...words, ...Array.from(text, (character) => character.charCodeAt(0))]));
}

/** A short hash of a program's words (FNV-1a), recorded with MPLAB X's results so a changed program can't pass. */
export function fingerprint(words: Uint16Array): string {
  let hash = 0x811c9dc5;
  for (const word of words) {
    hash = Math.imul(hash ^ (word & 0xff), 0x01000193);
    hash = Math.imul(hash ^ (word >> 8), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** A chip family's comparison programs, as `npm run pic-comparison` (scripts/pic-comparison.ts) runs them. */
export interface ComparisonFamily<Program extends { name: string; mplabDiffers?: string }> {
  /** The device MDB simulates. */
  device: string;
  /** The file MPLAB X's results are recorded in, from the repository's root. */
  recording: string;
  /** Bytes of data memory, from address 0, that MDB prints for each program. */
  dataBytes: number;
  programs: Program[];
  /**
   * The program as a HEX file, the address of its `done` label, its fingerprint, and its stimulus as an SCL file if it
   * has one.
   */
  build(program: Program): { hex: string; done: number; fingerprint: string; stimulus?: string };
  runOnEnki(program: Program): PicSnapshot;
  /** The compared part of data memory, from every byte MDB printed, as two hex digits each. */
  compared(memory: string[]): string;
  differences(mplab: PicSnapshot, enki: PicSnapshot): string[];
}

export const PIC16_COMPARISON: ComparisonFamily<ComparisonProgram> = {
  device: 'PIC16F877A',
  recording: 'firmware/pic-comparison/mplab.json',
  dataBytes: 0x200,
  programs: COMPARISON_PROGRAMS,
  build(program) {
    const { words, done } = assembleProgram(program);
    const { stimulus } = program;
    return {
      hex: writePicHex(words, CONFIG_WORD),
      done,
      fingerprint: fingerprintWith(words, stimulus),
      ...(stimulus && { stimulus: stimulusScl('PIC16F877A', stimulus, PIC16F877A.analogInputs!.channels) }),
    };
  },
  runOnEnki,
  compared: (memory) => COMPARED_ADDRESSES.map((address) => memory[address]).join(''),
  differences,
};
