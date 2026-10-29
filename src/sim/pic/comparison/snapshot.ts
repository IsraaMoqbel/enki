import { PIC16F877A } from '../chips';
import { PicCpu } from '../picCpu';
import { assemble } from '../testAssembler';
import type { ComparisonProgram } from './programs';

/**
 * The configuration word the programs run with (Register 14-1 of the datasheet): HS oscillator, and the watchdog
 * timer, brown-out reset and low-voltage programming off.
 */
export const CONFIG_WORD = 0x3f3a;

function addresses(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

const REGISTER_NAMES: Record<number, string> = {
  0x03: 'STATUS',
  0x04: 'FSR',
  0x0a: 'PCLATH',
  0x0b: 'INTCON',
  0x0c: 'PIR1',
  0x8c: 'PIE1',
  0x7f: 'W (saved at 0x7F)',
};

/**
 * The data addresses compared when a program ends: the core and interrupt registers, which have no peripheral behind
 * them, and every general purpose register in the 4 banks (common RAM once).
 */
export const COMPARED_ADDRESSES = [
  0x03,
  0x04,
  0x0a,
  0x0b,
  0x0c,
  0x8c,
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

/** What `npm run pic-comparison` records from MPLAB X, in firmware/pic-comparison/mplab.json. */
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

/** Runs a program on Enki's simulator until it reaches `done`. */
export function runOnEnki(program: ComparisonProgram, limit = 100_000): PicSnapshot {
  const { words, done } = assembleProgram(program);
  const cpu = new PicCpu(PIC16F877A, { words, config: CONFIG_WORD });
  for (let steps = 0; cpu.pc !== done; steps++) {
    if (steps === limit) throw new Error(`${program.name} didn't reach done in ${limit} instructions`);
    cpu.step();
  }
  return {
    cycles: cpu.cycles / 4,
    memory: COMPARED_ADDRESSES.map((address) => cpu.read(address).toString(16).padStart(2, '0')).join(''),
  };
}

/** What differs between how a program ended in MPLAB X and in Enki, one line per difference. */
export function differences(mplab: PicSnapshot, enki: PicSnapshot): string[] {
  const found: string[] = [];
  if (mplab.cycles !== enki.cycles) found.push(`cycles: MPLAB X ${mplab.cycles}, Enki ${enki.cycles}`);
  COMPARED_ADDRESSES.forEach((address, index) => {
    const [inMplab, inEnki] = [mplab, enki].map((snapshot) => snapshot.memory.slice(index * 2, index * 2 + 2));
    if (inMplab === inEnki) return;
    const name = REGISTER_NAMES[address] ?? `0x${address.toString(16).padStart(3, '0')}`;
    found.push(`${name}: MPLAB X 0x${inMplab}, Enki 0x${inEnki}`);
  });
  return found;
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
