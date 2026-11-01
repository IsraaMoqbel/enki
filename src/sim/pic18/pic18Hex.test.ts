import { expect, test } from 'vitest';
import { PIC18F4550 } from './chips';
import { emptyProgram, loadPic18Hex, writePic18Hex } from './pic18Hex';

test('a program written as HEX reads back the same: program memory, ID locations and configuration bytes', () => {
  const program = emptyProgram(PIC18F4550);
  program.bytes.set([0x12, 0x0e, 0x20, 0x6e], 0);
  program.bytes.set([0xff, 0xd7], 0x7ffe);
  program.ids.set([1, 2, 3]);
  program.config.set([0x00, 0x0c, 0x1f, 0x1e, 0x00, 0x81, 0x81]);
  const hex = writePic18Hex(program, PIC18F4550);
  expect(hex).toContain(':020000040030CA'); // the configuration bytes' upper address
  expect(loadPic18Hex(hex, PIC18F4550)).toEqual(program);
});

test('configuration bytes a HEX file leaves out keep their erased values; bits the chip lacks read as 0', () => {
  const hex = [':020000040030CA', ':0100060047B2', ':01000100FFFF', ':00000001FF'].join('\n');
  const { config, bytes } = loadPic18Hex(hex, PIC18F4550);
  expect([...config]).toEqual([0x00, 0xcf, 0x1f, 0x1f, 0x00, 0x83, 0x45, 0x00, 0x0f, 0xc0, 0x0f, 0xe0, 0x0f, 0x40]);
  expect(bytes.every((byte) => byte === 0xff)).toBe(true);
});

test('data EEPROM records are skipped', () => {
  const hex = [':0200000400F00A', ':02000000AA55FF', ':00000001FF'].join('\n');
  expect(loadPic18Hex(hex, PIC18F4550)).toEqual(emptyProgram(PIC18F4550));
});
