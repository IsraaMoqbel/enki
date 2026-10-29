import { describe, expect, test } from 'vitest';
import { assemble } from './testAssembler';

describe('test assembler', () => {
  // Every instruction of Table 15-2 (DS39582B) with f = 0x25, b = 3, k = 0x5a or 0x5a5, written as the table's bits.
  test.each([
    ['addwf 0x25, f', '00 0111 1010 0101'],
    ['andwf 0x25, w', '00 0101 0010 0101'],
    ['clrf 0x25', '00 0001 1010 0101'],
    ['clrw', '00 0001 0000 0000'],
    ['comf 0x25, f', '00 1001 1010 0101'],
    ['decf 0x25, f', '00 0011 1010 0101'],
    ['decfsz 0x25, f', '00 1011 1010 0101'],
    ['incf 0x25, f', '00 1010 1010 0101'],
    ['incfsz 0x25, f', '00 1111 1010 0101'],
    ['iorwf 0x25, f', '00 0100 1010 0101'],
    ['movf 0x25, f', '00 1000 1010 0101'],
    ['movwf 0x25', '00 0000 1010 0101'],
    ['nop', '00 0000 0000 0000'],
    ['rlf 0x25, f', '00 1101 1010 0101'],
    ['rrf 0x25, f', '00 1100 1010 0101'],
    ['subwf 0x25, f', '00 0010 1010 0101'],
    ['swapf 0x25, f', '00 1110 1010 0101'],
    ['xorwf 0x25, f', '00 0110 1010 0101'],
    ['bcf 0x25, 3', '01 0001 1010 0101'],
    ['bsf 0x25, 3', '01 0101 1010 0101'],
    ['btfsc 0x25, 3', '01 1001 1010 0101'],
    ['btfss 0x25, 3', '01 1101 1010 0101'],
    ['addlw 0x5a', '11 1110 0101 1010'],
    ['andlw 0x5a', '11 1001 0101 1010'],
    ['call 0x5a5', '10 0101 1010 0101'],
    ['clrwdt', '00 0000 0110 0100'],
    ['goto 0x5a5', '10 1101 1010 0101'],
    ['iorlw 0x5a', '11 1000 0101 1010'],
    ['movlw 0x5a', '11 0000 0101 1010'],
    ['retfie', '00 0000 0000 1001'],
    ['retlw 0x5a', '11 0100 0101 1010'],
    ['return', '00 0000 0000 1000'],
    ['sleep', '00 0000 0110 0011'],
    ['sublw 0x5a', '11 1100 0101 1010'],
    ['xorlw 0x5a', '11 1010 0101 1010'],
  ])('%s is %s', (source, bits) => {
    expect(assemble(source).words[0]).toBe(Number.parseInt(bits.replaceAll(' ', ''), 2));
  });

  test('labels, org, $, names, high() and low()', () => {
    const { words, labels } = assemble(`
          goto start      ; comment
          org 0x123
  start:  movlw high(start)
          movlw low(start + 1)
          bsf STATUS, RP0
          goto $
          movwf PIE1      ; bank 1: the instruction keeps the low 7 bits`);
    expect(labels.start).toBe(0x123);
    expect([...words.subarray(0x123, 0x128)]).toEqual([0x3001, 0x3024, 0x1683, 0x2926, 0x008c]);
    expect(words[0]).toBe(0x2923);
    expect(words[1]).toBe(0x3fff);
  });

  test('rejects mistakes', () => {
    expect(() => assemble('movlw 0x100')).toThrow(/Line 1: .*out of range/);
    expect(() => assemble('bsf STATUS, 8')).toThrow(/out of range/);
    expect(() => assemble('goto nowhere')).toThrow(/unknown value/);
    expect(() => assemble('push')).toThrow(/unknown instruction/);
  });
});
