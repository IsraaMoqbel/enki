import { loadIntelHex } from '../intelHex';
import type { Pic18Chip } from './chips';

/** Byte addresses of the ID locations and configuration bytes, which only a programmer writes. */
export const ID_ADDRESS = 0x200000;
export const CONFIG_ADDRESS = 0x300000;
const ID_BYTES = 8;
/** What an erased byte of flash reads. An erased word, 0xFFFF, runs as NOP. */
export const ERASED = 0xff;

export interface Pic18Program {
  /** Program memory, a byte per address, ERASED where the program has nothing. Words are low byte first. */
  bytes: Uint8Array;
  /** The configuration bytes at 0x300000–0x30000D. */
  config: Uint8Array;
  /** The ID locations at 0x200000–0x200007. */
  ids: Uint8Array;
}

/**
 * Reads a HEX file as SDCC, XC8 and MPASM write it for a PIC18: byte addresses, with program memory from 0, the ID
 * locations at 0x200000 and the configuration bytes at 0x300000. Configuration bytes it leaves out keep their erased
 * values, and their unimplemented bits read as 0. Data EEPROM bytes (0xF00000) are skipped: the board's EEPROM keeps
 * what programs write instead.
 */
export function loadPic18Hex(hex: string, chip: Pic18Chip): Pic18Program {
  const program = emptyProgram(chip);
  loadIntelHex(hex, (address, data) =>
    data.forEach((byte, offset) => {
      const at = address + offset;
      if (at < program.bytes.length) program.bytes[at] = byte;
      else if (at >= ID_ADDRESS && at < ID_ADDRESS + ID_BYTES) program.ids[at - ID_ADDRESS] = byte;
      else if (at >= CONFIG_ADDRESS && at < CONFIG_ADDRESS + program.config.length) {
        program.config[at - CONFIG_ADDRESS] = byte & chip.configBits[at - CONFIG_ADDRESS];
      }
    }),
  );
  return program;
}

/** An erased chip: nothing in program memory or the ID locations, and the configuration bytes as they come. */
export function emptyProgram(chip: Pic18Chip): Pic18Program {
  return {
    bytes: new Uint8Array(chip.programBytes).fill(ERASED),
    config: Uint8Array.from(chip.configDefaults),
    ids: new Uint8Array(ID_BYTES).fill(ERASED),
  };
}

/**
 * Writes a program as a HEX file laid out as loadPic18Hex reads it. Erased stretches of program memory are left out;
 * the configuration bytes are all written, except those the chip doesn't have.
 */
export function writePic18Hex(program: Pic18Program, chip: Pic18Chip): string {
  const records: string[] = [];
  let upper = -1;
  const data = (address: number, bytes: number[]) => {
    if (address >>> 16 !== upper) {
      upper = address >>> 16;
      records.push(record(EXTENDED_LINEAR_ADDRESS, 0, [upper >> 8, upper & 0xff]));
    }
    records.push(record(DATA, address & 0xffff, bytes));
  };
  const chunks = (start: number, bytes: Uint8Array) => {
    for (let offset = 0; offset < bytes.length; offset += BYTES_PER_RECORD) {
      const chunk = [...bytes.subarray(offset, offset + BYTES_PER_RECORD)];
      if (!chunk.every((byte) => byte === ERASED)) data(start + offset, chunk);
    }
  };
  chunks(0, program.bytes);
  chunks(ID_ADDRESS, program.ids);
  program.config.forEach((byte, index) => {
    if (chip.configBits[index]) data(CONFIG_ADDRESS + index, [byte]);
  });
  records.push(record(END_OF_FILE, 0, []));
  return `${records.join('\n')}\n`;
}

const DATA = 0x00;
const END_OF_FILE = 0x01;
const EXTENDED_LINEAR_ADDRESS = 0x04;
const BYTES_PER_RECORD = 16;

function record(type: number, address: number, data: number[]): string {
  const bytes = [data.length, address >> 8, address & 0xff, type, ...data];
  const checksum = -bytes.reduce((sum, byte) => sum + byte, 0) & 0xff;
  return `:${[...bytes, checksum].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}
