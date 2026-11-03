import { expect, test } from 'vitest';
import type { DwarfOperation, ValueType } from '../../shared/compileApi';
import { evaluate, evaluateAddress, formatBytes, formatNumber } from './values';

const INT: ValueType = { kind: 'int', size: 2, signed: true };
const FLOAT: ValueType = { kind: 'float', size: 4 };

test('values show as the watch shows them, low byte first', () => {
  const float = new Uint8Array(new Float32Array([0.1]).buffer);
  expect(formatBytes(INT, Uint8Array.of(0xfe, 0xff))).toBe('-2');
  expect(formatBytes({ kind: 'int', size: 4, signed: false }, Uint8Array.of(0x40, 0x42, 0x0f, 0))).toBe('1000000');
  expect(formatBytes({ kind: 'int', size: 8, signed: true }, Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0x80))).toBe('-9223372036854775807');
  expect(formatBytes(FLOAT, float)).toBe('0.1');
  expect(formatBytes({ kind: 'bool' }, Uint8Array.of(2))).toBe('true');
  expect(formatBytes({ kind: 'char' }, Uint8Array.of(65))).toBe("'A'");
  expect(formatBytes({ kind: 'char' }, Uint8Array.of(10))).toBe('10');
  expect(formatBytes({ kind: 'other', name: 'Servo' }, Uint8Array.of(1))).toBeNull();
});

test('arrays show their first elements, and char arrays their text up to the first 0', () => {
  const bytes = { kind: 'array', of: { kind: 'int', size: 1, signed: false }, count: 10 } as const;
  expect(formatBytes(bytes, Uint8Array.from({ length: 10 }, (_, i) => i))).toBe('{0, 1, 2, 3, 4, 5, 6, 7, …}');
  const grid = { kind: 'array', of: { kind: 'array', of: INT, count: 2 }, count: 2 } as const;
  expect(formatBytes(grid, Uint8Array.of(1, 0, 2, 0, 3, 0, 4, 0))).toBe('{{1, 2}, {3, 4}}');
  const text = { kind: 'array', of: { kind: 'char' }, count: 6 } as const;
  expect(formatBytes(text, Uint8Array.of(0x48, 0x22, 0x0a, 0, 0x78, 0))).toBe('"H\\"\\n"');
});

test('a worked-out value takes the variable’s type', () => {
  expect(formatNumber(INT, 70000, false)).toBe('4464');
  expect(formatNumber(FLOAT, 2.5, true)).toBe('2.5');
  expect(formatNumber({ kind: 'bool' }, 0, false)).toBe('false');
});

/** An AVR's data memory, whose registers are its first 32 bytes, with SP at 0x5D. */
function memory(values: Record<number, number>) {
  const data = new Uint8Array(0x900);
  for (const [address, value] of Object.entries(values)) data[Number(address)] = value;
  return { read: (address: number, length: number) => data.slice(address, address + length) };
}

test('expressions find values in registers, on the stack, and work them out', () => {
  const avr = memory({ 24: 0x34, 25: 0x12, 28: 0x00, 29: 0x08, 0x5d: 0xf0, 0x5e: 0x08, 0x802: 7, 0x8f3: 9 });
  const inPieces: DwarfOperation[] = [
    { op: 'register', register: 24 },
    { op: 'piece', size: 1 },
    { op: 'register', register: 25 },
    { op: 'piece', size: 1 },
  ];
  expect(evaluate(inPieces, 2, avr, () => null)).toEqual({ bytes: Uint8Array.of(0x34, 0x12) });
  expect(evaluate([{ op: 'register', register: 24 }], 2, avr, () => null)).toEqual({ bytes: Uint8Array.of(0x34, 0x12) });

  // Y (r28:r29) plus 2, and SP (register 32) plus 3, as a frame base, with a variable 3 bytes past it.
  expect(evaluate([{ op: 'baseRegister', register: 28, offset: 2 }], 1, avr, () => null)).toEqual({ bytes: Uint8Array.of(7) });
  const frameBase = evaluateAddress([{ op: 'baseRegister', register: 32, offset: 3 }], avr);
  expect(frameBase).toBe(0x8f3);
  expect(evaluate([{ op: 'frameBase', offset: 0 }], 1, avr, () => frameBase)).toEqual({ bytes: Uint8Array.of(9) });

  // volts = reading * 5.0 / 1023, worked out from reading in r24:r25.
  const volts: DwarfOperation[] = [
    { op: 'baseRegister', register: 24, offset: 0 },
    { op: 'convert', to: INT },
    { op: 'convert', to: FLOAT },
    { op: 'constant', value: 5, float: true },
    { op: 'arithmetic', operator: 'mul' },
    { op: 'constant', value: 1023, float: true },
    { op: 'arithmetic', operator: 'div' },
    { op: 'stackValue' },
  ];
  const found = evaluate(volts, 4, avr, () => null);
  expect(found && 'value' in found && formatNumber(FLOAT, found.value, found.float)).toBe('22.7761');

  // A loop's counter before it's kept anywhere is the constant 0; a frame base nobody can find leaves it unknown.
  expect(evaluate([{ op: 'constant', value: 0 }, { op: 'stackValue' }], 2, avr, () => null)).toEqual({ value: 0, float: false });
  expect(evaluate([{ op: 'frameBase', offset: 1 }], 2, avr, () => null)).toBeNull();
});
