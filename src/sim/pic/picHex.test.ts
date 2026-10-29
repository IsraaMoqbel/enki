import { describe, expect, test } from 'vitest';
import { PIC16F877A } from './chips';
import { PicCpu } from './picCpu';
import { ERASED, loadPicHex, writePicHex } from './picHex';

/** One Intel HEX record with its checksum. */
function record(type: number, address: number, bytes: number[]): string {
  const fields = [bytes.length, address >> 8, address & 0xff, type, ...bytes];
  const checksum = -fields.reduce((sum, byte) => sum + byte, 0) & 0xff;
  return `:${[...fields, checksum].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

/** A HEX file as XC8 writes it: words little-endian at byte address word × 2, behind an extended linear address. */
function hexFile(...records: string[]): string {
  return [record(4, 0, [0, 0]), ...records, record(1, 0, [])].join('\n');
}

describe('loadPicHex', () => {
  test('reads 14-bit words little-endian at byte address word × 2', () => {
    // movlw 0x05 at 0x0000, goto 0x0001 at 0x0001, movwf 0x20 at 0x0800
    const { words } = loadPicHex(
      hexFile(record(0, 0x0000, [0x05, 0x30, 0x01, 0x28]), record(0, 0x1000, [0xa0, 0x00])),
      PIC16F877A,
    );
    expect(words).toHaveLength(0x2000);
    expect([words[0], words[1], words[0x800]]).toEqual([0x3005, 0x2801, 0x00a0]);
  });

  test('words the file leaves out are erased (0x3FFF), and only 14 bits are kept', () => {
    const { words } = loadPicHex(hexFile(record(0, 0x0002, [0xff, 0xff])), PIC16F877A);
    expect([words[0], words[1], words[0x1fff]]).toEqual([0x3fff, 0x3fff, 0x3fff]);
  });

  test('reads the config word at 0x2007 and accepts ID locations and EEPROM data', () => {
    const { config } = loadPicHex(
      hexFile(
        record(0, 0x4000, [0x01, 0x00, 0x02, 0x00]), // ID locations 0x2000–0x2001
        record(0, 0x400e, [0x72, 0x3f]), // config word
        record(0, 0x4200, [0x12, 0x00, 0x34, 0x00]), // EEPROM bytes 0 and 1
      ),
      PIC16F877A,
    );
    expect(config).toBe(0x3f72);
    expect(loadPicHex(hexFile(), PIC16F877A).config).toBe(0x3fff);
  });

  test('the CPU runs what it loads and keeps the config word', () => {
    // movlw 0x2a, movwf 0x20, goto $
    const program = loadPicHex(
      hexFile(record(0, 0x0000, [0x2a, 0x30, 0xa0, 0x00, 0x02, 0x28]), record(0, 0x400e, [0x72, 0x3f])),
      PIC16F877A,
    );
    const cpu = new PicCpu(PIC16F877A, program);
    for (let i = 0; i < 4; i++) cpu.step();
    expect(cpu.read(0x20)).toBe(0x2a);
    expect(cpu.pc).toBe(2);
    expect(cpu.config).toBe(0x3f72);
  });

  test('the CPU needs as many words as the chip has', () => {
    expect(() => new PicCpu(PIC16F877A, { words: new Uint16Array(0x1000), config: 0x3fff })).toThrow(RangeError);
  });
});

describe('writePicHex', () => {
  test('writes what loadPicHex reads back, leaving out erased words', () => {
    const words = new Uint16Array(PIC16F877A.programWords).fill(ERASED);
    words.set([0x3005, 0x2801], 0);
    words[0x1fff] = 0x0008;
    const hex = writePicHex(words, 0x3f3a);
    expect(loadPicHex(hex, PIC16F877A)).toEqual({ words, config: 0x3f3a });
    // An extended address, a record for 0x0000–0x0007 and one for 0x1FF8–0x1FFF, the config word, end of file.
    expect(hex.trim().split('\n')).toHaveLength(5);
  });
});
