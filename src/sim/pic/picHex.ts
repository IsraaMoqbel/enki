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
