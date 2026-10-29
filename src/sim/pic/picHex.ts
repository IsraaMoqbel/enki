import { loadIntelHex } from '../intelHex';
import type { PicChip } from './chips';

/** Word address of the configuration word, beyond program memory where only a programmer reaches it. */
export const CONFIG_ADDRESS = 0x2007;
/** What an erased (unprogrammed) word of flash reads. */
export const ERASED = 0x3fff;
/** Words a PIC16 HEX file can hold: program memory, ID locations (0x2000–0x2003), config word, data EEPROM (0x2100–). */
const HEX_WORDS = 0x2200;

export interface PicProgram {
  /** Program memory: 14-bit words, ERASED where the program has nothing. */
  words: Uint16Array;
  /** The configuration word, ERASED if the HEX file doesn't set it. */
  config: number;
}

/** Writes program memory and the configuration word as a HEX file laid out as loadPicHex reads it. */
export function writePicHex(words: Uint16Array, config: number): string {
  const records = [record(EXTENDED_LINEAR_ADDRESS, 0, [0, 0])];
  for (let address = 0; address < words.length; address += WORDS_PER_RECORD) {
    const chunk = [...words.subarray(address, address + WORDS_PER_RECORD)];
    if (chunk.every((word) => word === ERASED)) continue;
    records.push(record(DATA, address * 2, chunk.flatMap((word) => [word & 0xff, word >> 8])));
  }
  records.push(record(DATA, CONFIG_ADDRESS * 2, [config & 0xff, config >> 8]));
  records.push(record(END_OF_FILE, 0, []));
  return `${records.join('\n')}\n`;
}

const DATA = 0x00;
const END_OF_FILE = 0x01;
const EXTENDED_LINEAR_ADDRESS = 0x04;
const WORDS_PER_RECORD = 8;

function record(type: number, address: number, data: number[]): string {
  const bytes = [data.length, address >> 8, address & 0xff, type, ...data];
  const checksum = -bytes.reduce((sum, byte) => sum + byte, 0) & 0xff;
  return `:${[...bytes, checksum].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

/**
 * Reads a HEX file as XC8 and MPASM write it for a PIC16: each 14-bit word takes two bytes, low byte first, at byte
 * address word address × 2.
 */
export function loadPicHex(hex: string, chip: PicChip): PicProgram {
  const image = new Uint8Array(HEX_WORDS * 2).fill(0xff);
  loadIntelHex(hex, image);
  const word = (address: number) => (image[address * 2] | (image[address * 2 + 1] << 8)) & ERASED;
  const words = new Uint16Array(chip.programWords);
  for (let address = 0; address < words.length; address++) words[address] = word(address);
  return { words, config: word(CONFIG_ADDRESS) };
}
