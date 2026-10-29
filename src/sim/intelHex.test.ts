import { describe, expect, test } from 'vitest';
import { loadIntelHex } from './intelHex';

describe('loadIntelHex', () => {
  test('copies data records to their address', () => {
    const flash = new Uint8Array(0x40);
    loadIntelHex(':0300300002337A1E\n:00000001FF\n', flash);
    expect([...flash.subarray(0x30, 0x33)]).toEqual([0x02, 0x33, 0x7a]);
  });

  test('applies extended linear addresses', () => {
    const flash = new Uint8Array(0x10010);
    loadIntelHex(':020000040001F9\n:01000F00AB45\n:00000001FF', flash);
    expect(flash[0x1000f]).toBe(0xab);
  });

  test('rejects a bad checksum', () => {
    expect(() => loadIntelHex(':0300300002337A1F', new Uint8Array(0x40))).toThrow(/checksum/);
  });
});
