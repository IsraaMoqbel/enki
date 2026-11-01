import { describe, expect, test } from 'vitest';
import { PIC18F4550 } from './chips';
import {
  BSR,
  INTCON,
  INTCON2,
  PCLATH,
  PCLATU,
  Pic18Cpu,
  PRODH,
  PRODL,
  RCON,
  STATUS,
  STKPTR,
  TABLAT,
  WREG,
} from './pic18Cpu';
import { emptyProgram } from './pic18Hex';
import { assemble } from './testAssembler';

// Section, table and register numbers are from the PIC18F4550 datasheet (DS39632E).

const FLAGS = { C: 0x01, DC: 0x02, Z: 0x04, OV: 0x08, N: 0x10 };
const PIR1 = 0xf9e;
const PIE1 = 0xf9d;
const IPR1 = 0xf9f;
const OSCCON = 0xfd3;
/** `bra $`, which the tests end with. */
const HALT = 0xd7ff;

function load(source: string, change?: (program: ReturnType<typeof emptyProgram>) => void) {
  const { bytes, labels } = assemble(source);
  const program = emptyProgram(PIC18F4550);
  program.bytes.set(bytes);
  change?.(program);
  return { cpu: new Pic18Cpu(PIC18F4550, program), labels };
}

function word(cpu: Pic18Cpu, address: number): number {
  return cpu.program[address] | (cpu.program[address + 1] << 8);
}

/** Runs until the next instruction is a `bra $`. */
function runToHalt(cpu: Pic18Cpu, limit = 10_000) {
  for (let i = 0; i < limit; i++) {
    if (!cpu.sleeping && word(cpu, cpu.pc) === HALT) return;
    cpu.step();
  }
  throw new Error('The program never reached bra $');
}

/** Assembles `source`, lets `setup` set registers, and runs it to the end. */
function run(source: string, setup?: (cpu: Pic18Cpu) => void) {
  const loaded = load(`${source}\n bra $`);
  setup?.(loaded.cpu);
  runToHalt(loaded.cpu);
  return loaded;
}

/** STATUS bits written as names, such as "C Z N". */
function flagBits(names: string): number {
  return names
    .split(' ')
    .filter(Boolean)
    .reduce((bits, name) => bits | FLAGS[name as keyof typeof FLAGS], 0);
}

/** The flags set in STATUS, such as "C Z N". */
function flags(cpu: Pic18Cpu): string {
  const status = cpu.read(STATUS);
  return (['C', 'DC', 'Z', 'OV', 'N'] as const).filter((name) => status & FLAGS[name]).join(' ');
}

/** Instruction cycles from power-on. */
const cycles = (cpu: Pic18Cpu) => cpu.cycles / 4;

describe('instructions', () => {
  // [instruction, W, register 0x20, flags before, W after, flags after]
  test.each([
    // C is a carry, DC a carry out of bit 3, OV a change of sign, N bit 7 of the result (Register 5-2).
    ['addwf 0x20, w', 0x01, 0x0f, '', 0x10, 'DC'],
    ['addwf 0x20, w', 0x01, 0xff, '', 0x00, 'C DC Z'],
    ['addwf 0x20, w', 0x80, 0x80, '', 0x00, 'C Z OV'],
    ['addwf 0x20, w', 0x01, 0x7f, '', 0x80, 'DC OV N'],
    ['addwf 0x20, w', 0x34, 0x12, 'C DC Z OV N', 0x46, ''],
    ['addwfc 0x20, w', 0x34, 0x12, 'C', 0x47, ''],
    ['addwfc 0x20, w', 0x00, 0xff, 'C', 0x00, 'C DC Z'],
    ['addlw 0x15', 0x10, 0, 'C DC Z OV N', 0x25, ''],
    ['addlw 0x08', 0x08, 0, '', 0x10, 'DC'],
    // In subtraction C and DC mean "no borrow".
    ['subwf 0x20, w', 0x03, 0x05, '', 0x02, 'C DC'],
    ['subwf 0x20, w', 0x05, 0x03, 'C DC Z', 0xfe, 'N'],
    ['subwf 0x20, w', 0x05, 0x05, '', 0x00, 'C DC Z'],
    ['subwf 0x20, w', 0x01, 0x80, '', 0x7f, 'C OV'],
    ['subwfb 0x20, w', 0x03, 0x05, 'C', 0x02, 'C DC'],
    ['subwfb 0x20, w', 0x03, 0x05, '', 0x01, 'C DC'],
    ['subwfb 0x20, w', 0x05, 0x05, '', 0xff, 'N'],
    ['subfwb 0x20, w', 0x05, 0x03, 'C', 0x02, 'C DC'],
    ['subfwb 0x20, w', 0x05, 0x03, '', 0x01, 'C DC'],
    ['sublw 0x02', 0x01, 0, '', 0x01, 'C DC'],
    ['sublw 0x02', 0x03, 0, 'C DC Z', 0xff, 'N'],
    ['incf 0x20, w', 0, 0x7f, '', 0x80, 'DC OV N'],
    ['incf 0x20, w', 0, 0xff, '', 0x00, 'C DC Z'],
    ['decf 0x20, w', 0, 0x80, '', 0x7f, 'C OV'],
    ['decf 0x20, w', 0, 0x01, '', 0x00, 'C DC Z'],
    ['decf 0x20, w', 0, 0x00, 'C DC Z', 0xff, 'N'],
    // Logic and moves set Z and N only.
    ['andwf 0x20, w', 0xf0, 0x0f, 'C DC OV', 0x00, 'C DC Z OV'],
    ['iorwf 0x20, w', 0x80, 0x01, '', 0x81, 'N'],
    ['xorwf 0x20, w', 0xff, 0xff, '', 0x00, 'Z'],
    ['comf 0x20, w', 0, 0x0f, 'C', 0xf0, 'C N'],
    ['movf 0x20, w', 0x55, 0x00, '', 0x00, 'Z'],
    ['andlw 0x0f', 0xf0, 0, 'N', 0x00, 'Z'],
    ['iorlw 0x80', 0x01, 0, '', 0x81, 'N'],
    ['xorlw 0x0f', 0x0f, 0, 'C', 0x00, 'C Z'],
    ['movlw 0x00', 0x55, 0, 'C DC Z OV N', 0x00, 'C DC Z OV N'],
    // Rotates: through the carry, or around without it.
    ['rlcf 0x20, w', 0, 0x80, 'C', 0x01, 'C'],
    ['rlcf 0x20, w', 0, 0x40, '', 0x80, 'N'],
    ['rrcf 0x20, w', 0, 0x01, '', 0x00, 'C Z'],
    ['rrcf 0x20, w', 0, 0x02, 'C', 0x81, 'N'],
    ['rlncf 0x20, w', 0, 0x81, 'C', 0x03, 'C'],
    ['rrncf 0x20, w', 0, 0x01, '', 0x80, 'N'],
    ['swapf 0x20, w', 0, 0x12, 'Z', 0x21, 'Z'],
    // DAW, as in its examples in section 26.0.
    ['daw', 0xa5, 0, '', 0x05, 'C'],
    ['daw', 0xce, 0, '', 0x34, 'C'],
    ['daw', 0x09, 0, 'DC', 0x0f, 'DC'],
  ])('%s with W = %i, f = %i', (instruction, w, f, before, wAfter, after) => {
    const { cpu } = run(` ${instruction}`, (cpu) => {
      cpu.w = w;
      cpu.write(0x20, f);
      cpu.write(STATUS, flagBits(before));
    });
    expect(cpu.w).toBe(wAfter);
    expect(flags(cpu)).toBe(after);
    expect(cpu.read(0x20)).toBe(f);
  });

  test('d = f puts the result back in the register and leaves W alone', () => {
    const { cpu } = run(' movlw 0x05\n movwf 0x20\n movlw 0x03\n subwf 0x20, f\n negf 0x21\n setf 0x22\n clrf 0x23');
    expect(cpu.w).toBe(0x03);
    expect(cpu.read(0x20)).toBe(0x02);
    expect(cpu.read(0x22)).toBe(0xff);
    expect(cpu.read(0x23)).toBe(0x00);
    expect(flags(cpu)).toBe('C DC Z'); // from NEGF 0; CLRF sets only Z
  });

  test.each([
    [0x00, 0x00, 'C DC Z'],
    [0x01, 0xff, 'N'],
    [0x80, 0x80, 'DC OV N'],
    [0x10, 0xf0, 'DC N'],
  ])('NEGF %i gives %i', (value, result, after) => {
    const { cpu } = run(' negf 0x20', (cpu) => cpu.write(0x20, value));
    expect(cpu.read(0x20)).toBe(result);
    expect(flags(cpu)).toBe(after);
  });

  test('MULWF and MULLW put the unsigned product in PRODH:PRODL and change no flags', () => {
    const { cpu } = run(' movlw 0xff\n movwf 0x20\n mulwf 0x20\n movff prodh, 0x30\n movff prodl, 0x31\n movlw 0x12\n mullw 0x34');
    expect([cpu.read(0x30), cpu.read(0x31)]).toEqual([0xfe, 0x01]);
    expect([cpu.read(PRODH), cpu.read(PRODL)]).toEqual([0x03, 0xa8]);
    expect(flags(cpu)).toBe('');
  });

  test('BSF, BCF and BTG', () => {
    const { cpu } = run(' bsf 0x20, 7\n bsf 0x20, 0\n bcf 0x20, 0\n btg 0x20, 3\n btg 0x20, 7');
    expect(cpu.read(0x20)).toBe(0x08);
  });

  // [skip instruction, register value, W, whether it skips]
  test.each([
    ['cpfseq', 5, 5, true],
    ['cpfseq', 5, 6, false],
    ['cpfsgt', 6, 5, true],
    ['cpfsgt', 5, 5, false],
    ['cpfsgt', 0x80, 0x7f, true],
    ['cpfslt', 4, 5, true],
    ['cpfslt', 5, 5, false],
    ['tstfsz', 0, 9, true],
    ['tstfsz', 1, 9, false],
    ['decfsz', 1, 0, true],
    ['decfsz', 2, 0, false],
    ['dcfsnz', 2, 0, true],
    ['dcfsnz', 1, 0, false],
    ['incfsz', 0xff, 0, true],
    ['incfsz', 0, 0, false],
    ['infsnz', 0, 0, true],
    ['infsnz', 0xff, 0, false],
  ])('%s with f = %i and W = %i skips: %s', (mnemonic, f, w, skips) => {
    const { cpu } = run(` ${mnemonic} 0x20\n bsf 0x21, 0`, (cpu) => {
      cpu.write(0x20, f);
      cpu.w = w;
    });
    expect(cpu.read(0x21)).toBe(skips ? 0 : 1);
    // A skip takes 2 cycles; without one, the instruction and BSF take 1 each.
    expect(cycles(cpu)).toBe(2);
  });

  test('a skip takes 2 cycles, or 3 over a two-word instruction, which it skips whole', () => {
    const { cpu } = load(' btfss 0x20, 0\n movff 0x21, 0x22\n btfsc 0x20, 0\n nop\n bra $');
    cpu.write(0x20, 1);
    cpu.write(0x21, 0x55);
    cpu.step();
    expect([cpu.pc, cycles(cpu)]).toEqual([6, 3]);
    cpu.step();
    expect([cpu.pc, cycles(cpu)]).toEqual([8, 4]);
    expect(cpu.read(0x22)).toBe(0);
  });

  test('BTFSC and BTFSS test the bit the instruction names', () => {
    const { cpu } = run(
      [0, 1, 2, 3, 4, 5, 6, 7].map((bit) => ` btfsc 0x20, ${bit}\n bsf 0x21, ${bit}\n btfss 0x20, ${bit}\n bsf 0x22, ${bit}`).join('\n'),
      (cpu) => cpu.write(0x20, 0x5a),
    );
    expect(cpu.read(0x21)).toBe(0x5a);
    expect(cpu.read(0x22)).toBe(0xa5);
  });

  test('a second word reached on its own runs as a NOP, as erased program memory does', () => {
    const { cpu } = load(' org 2\n goto 0x100');
    cpu.pc = 4;
    cpu.step();
    expect([cpu.pc, cycles(cpu)]).toEqual([6, 1]);
    cpu.pc = 0x7ffe;
    cpu.step();
    expect(cpu.pc).toBe(0x8000);
    cpu.step();
    expect(cpu.pc).toBe(0x8002);
  });

  test('the PC wraps from 0x1FFFFE to 0, and the extended instructions run as NOP', () => {
    const { cpu } = load(' org 0\n dw 0xe801, 0xea55, 0x0014');
    cpu.w = 7;
    for (let i = 0; i < 3; i++) cpu.step();
    expect([cpu.pc, cpu.w, cycles(cpu), cpu.read(0xfe9)]).toEqual([6, 7, 3, 0]);
    cpu.pc = 0x1ffffe;
    cpu.step();
    expect(cpu.pc).toBe(0);
  });
});

describe('STATUS as a destination (Register 5-2)', () => {
  test('CLRF STATUS sets Z and leaves the other flags', () => {
    const { cpu } = run(' clrf status', (cpu) => cpu.write(STATUS, 0x1b));
    expect(cpu.read(STATUS)).toBe(0x1f);
  });

  test('MOVWF, MOVFF, BSF and SWAPF write the flags; the top three bits read as 0', () => {
    const { cpu } = run(' movlw 0xff\n movwf status\n movff status, 0x20\n bcf status, 4\n swapf status, f');
    expect(cpu.read(0x20)).toBe(0x1f);
    expect(cpu.read(STATUS)).toBe(0x10);
  });

  test('an instruction that sets flags writes none of them; they come from its result', () => {
    const { cpu } = run(' movlw 0x10\n addwf status, f', (cpu) => cpu.write(STATUS, 0x01));
    expect(flags(cpu)).toBe('');
  });
});

describe('data memory (section 5.3)', () => {
  test('a = 0 reaches the access bank: 0x00–0x5F of bank 0, and the special registers from 0xF60', () => {
    const { cpu } = run(' movlb 3\n movlw 0x11\n movwf 0x20, a\n movlw 0x22\n movwf 0x5f, a\n movlw 0x80\n movwf 0xd8, a\n movlw 0x33\n movwf 0x60, a');
    expect(cpu.read(0x020)).toBe(0x11);
    expect(cpu.read(0x05f)).toBe(0x22);
    expect(cpu.read(STATUS)).toBe(0x00); // 0xD8 is STATUS, whose top bits read as 0
    expect(cpu.read(0x360)).toBe(0x00); // 0x60 is unimplemented 0xF60
  });

  test('a = 1 reaches the bank BSR selects, all eight with RAM', () => {
    const lines = [0, 1, 2, 3, 4, 5, 6, 7].map((bank) => ` movlb ${bank}\n movlw ${bank + 1}\n movwf 0x${bank}80, b`);
    const { cpu } = run(lines.join('\n'));
    for (let bank = 0; bank < 8; bank++) expect(cpu.read(bank * 0x100 + 0x80)).toBe(bank + 1);
    expect(cpu.read(BSR)).toBe(7);
  });

  test('banks 8 to 14 and unimplemented registers read as 0 and ignore writes', () => {
    const { cpu } = run(' movlb 8\n setf 0x00, b\n movlb 14\n setf 0xff, b\n setf 0xfd4\n movlb 15\n setf 0x61, b', (cpu) =>
      cpu.write(0xfaa, 0x55),
    );
    for (const address of [0x800, 0xeff, 0xfd4, 0xf61, 0xfaa]) expect(cpu.read(address)).toBe(0);
  });

  test('BSR, FSRnH and the stack registers keep only the bits they have', () => {
    const { cpu } = run(' setf bsr\n setf 0xfea\n setf 0xfe2\n setf 0xfda\n setf pclatu\n setf tblptru\n setf stkptr');
    expect([0xfe0, 0xfea, 0xfe2, 0xfda].map((address) => cpu.read(address))).toEqual([0x0f, 0x0f, 0x0f, 0x0f]);
    expect([cpu.read(PCLATU), cpu.read(0xff8), cpu.read(STKPTR)]).toEqual([0x1f, 0x3f, 0x1f]);
  });

  test('MOVFF copies between any two addresses, whatever BSR says, in 2 cycles', () => {
    const { cpu } = run(' movlb 5\n movff 0x123, 0x7ff\n movff 0x7ff, 0x020', (cpu) => cpu.write(0x123, 0x9c));
    expect([cpu.read(0x7ff), cpu.read(0x020)]).toEqual([0x9c, 0x9c]);
    expect(cycles(cpu)).toBe(1 + 2 + 2);
  });
});

describe('indirect addressing (section 5.4.3)', () => {
  test('POSTINC clears a block, and the FSR ends past it', () => {
    const { cpu } = run(' lfsr 0, 0x120\n movlw 16\nloop:\n clrf postinc0\n decfsz wreg\n bra loop', (cpu) => {
      for (let i = 0; i < 18; i++) cpu.write(0x11f + i, 0xaa);
    });
    for (let i = 0; i < 16; i++) expect(cpu.read(0x120 + i)).toBe(0);
    expect([cpu.read(0x11f), cpu.read(0x130)]).toEqual([0xaa, 0xaa]);
    expect([cpu.read(0xfea), cpu.read(0xfe9)]).toEqual([0x01, 0x30]);
  });

  test('PREINC moves first; POSTDEC after; INDF stays; PLUSW adds W as a signed number and stays', () => {
    const { cpu } = run(
      [
        ' lfsr 1, 0x200',
        ' movlw 1\n movwf preinc1', // 0x201
        ' movlw 2\n movwf postdec1', // 0x201, then 0x200
        ' movlw 3\n movwf indf1', // 0x200
        ' movlw 0xfe\n movwf plusw1', // 0x1FE
        ' lfsr 2, 0x000\n movlw 4\n movwf postdec2', // 0x000, then 0xFFF
      ].join('\n'),
    );
    expect([0x1fe, 0x200, 0x201].map((address) => cpu.read(address))).toEqual([0xfe, 3, 2]);
    expect([cpu.read(0xfe2), cpu.read(0xfe1)]).toEqual([0x02, 0x00]);
    expect([cpu.read(0xfda), cpu.read(0xfd9), cpu.read(0x000)]).toEqual([0x0f, 0xff, 4]);
  });

  test('a read-modify-write through POSTINC moves the FSR once', () => {
    const { cpu } = run(' lfsr 0, 0x30\n incf postinc0, f\n incf postinc0, f', (cpu) => cpu.write(0x30, 9));
    expect([cpu.read(0x30), cpu.read(0x31), cpu.read(0xfe9)]).toEqual([10, 1, 0x32]);
  });

  test('MOVFF copies a block from POSTINC0 to POSTINC1', () => {
    const { cpu } = run(' lfsr 0, 0x100\n lfsr 1, 0x300\n movff postinc0, postinc1\n movff postinc0, postinc1', (cpu) => {
      cpu.write(0x100, 0x12);
      cpu.write(0x101, 0x34);
    });
    expect([cpu.read(0x300), cpu.read(0x301), cpu.read(0xfe9), cpu.read(0xfe1)]).toEqual([0x12, 0x34, 0x02, 0x02]);
  });

  test('an INDF register reached through an FSR reads 0 and ignores writes', () => {
    const { cpu } = run(' lfsr 0, 0xfef\n movlw 0x55\n movwf indf0\n movf indf0, w');
    expect(cpu.w).toBe(0);
  });

  test('an FSR can point at a special register', () => {
    const { cpu } = run(' lfsr 2, 0xfe8\n movlw 0x42\n incf indf2, f');
    expect(cpu.w).toBe(0x43);
  });
});

describe('program flow', () => {
  test('GOTO, CALL and RETURN reach all of program memory, taking 2 cycles each', () => {
    const { cpu } = run(' call far\n bsf 0x20, 0\n goto end\n org 0x7000\nfar:\n bsf 0x20, 1\n return\nend:\n goto there\n org 0x7ff0\nthere:\n nop');
    expect(cpu.read(0x20)).toBe(0x03);
    expect(cpu.pc).toBe(0x7ff2);
  });

  test('BRA and RCALL go back and forth by 11-bit offsets', () => {
    const { cpu } = run(' rcall sub\n bra end\n org 0x700\nsub:\n incf 0x20, f\n return\nend:\n bsf 0x20, 7');
    expect(cpu.read(0x20)).toBe(0x81);
  });

  test.each([
    ['bz', 'Z', true],
    ['bz', '', false],
    ['bnz', '', true],
    ['bc', 'C', true],
    ['bnc', 'C', false],
    ['bov', 'OV', true],
    ['bnov', 'OV', false],
    ['bn', 'N', true],
    ['bnn', 'N', false],
  ])('%s with %s set branches: %s, taking 2 cycles if it does', (mnemonic, set, branches) => {
    const { cpu } = run(` ${mnemonic} over\n bsf 0x20, 0\nover:`, (cpu) => cpu.write(STATUS, flagBits(set)));
    expect(cpu.read(0x20)).toBe(branches ? 0 : 1);
    // A branch taken takes 2 cycles; one not taken and the BSF after it take 1 each.
    expect(cycles(cpu)).toBe(2);
  });

  test('a computed goto: reading PCL loads PCLATH and PCLATU, and the write to PCL takes 2 cycles', () => {
    const source = [
      ' movlw 4',
      ' call table',
      ' movwf 0x20',
      ' goto end',
      ' org 0x1200',
      'table:',
      ' addwf pcl, f',
      ' retlw 0x11',
      ' retlw 0x22',
      ' retlw 0x33',
      'end:',
    ].join('\n');
    const { cpu } = run(source);
    expect(cpu.read(0x20)).toBe(0x33);
    expect([cpu.read(PCLATH), cpu.read(PCLATU)]).toEqual([0x12, 0x00]);
    expect(cycles(cpu)).toBe(1 + 2 + 2 + 2 + 1 + 2);
  });

  test('a write to PCL keeps its lowest bit 0', () => {
    const { cpu } = run(' movlw 0\n movwf pclath\n movlw 9\n movwf pcl\n org 8\n bra $');
    expect(cpu.pc).toBe(8);
  });

  test('CALL FAST and RETURN FAST save and restore W, STATUS and BSR', () => {
    const { cpu } = run(' movlw 0x5a\n movlb 3\n bsf status, c\n call sub, fast\n bra end\nsub:\n clrf wreg\n movlb 9\n bcf status, c\n return fast\nend:');
    expect([cpu.w, cpu.read(BSR), flags(cpu)]).toEqual([0x5a, 3, 'C']);
  });
});

describe('the return stack (section 5.1.3)', () => {
  test('TOSU:TOSH:TOSL show the last return address, and STKPTR the number on the stack', () => {
    const { cpu } = run(' call sub\nsub:\n movff tosl, 0x20\n movff tosh, 0x21\n movff stkptr, 0x22', (cpu) => (cpu.pc = 0));
    expect([cpu.read(0x20), cpu.read(0x21), cpu.read(0x22)]).toEqual([4, 0, 1]);
    expect(cpu.returnStack).toEqual([4]);
  });

  test('PUSH puts the next address on the stack, POP takes one off, and a write to TOS changes where RETURN goes', () => {
    const { cpu } = run(' push\n push\n pop\n movlw low(there)\n movwf tosl\n movlw high(there)\n movwf tosh\n return\n bsf 0x20, 0\nthere:\n bsf 0x20, 1');
    expect(cpu.read(0x20)).toBe(0x02);
    expect(cpu.returnStack).toEqual([]);
  });

  /** A program that calls itself `depth` times, logging each call's depth through FSR0. */
  const recursion = (depth: number) =>
    load(` lfsr 0, 0x100\n movlw ${depth}\n movwf 0x20\nsub:\n movff stkptr, postinc0\n decf 0x20, f\n bz done\n rcall sub\ndone:\n bra $`, (program) => {
      program.config[6] &= ~0x01; // STVREN off
    });

  test('the stack holds 31 return addresses; the 31st push sets STKFUL', () => {
    const { cpu } = recursion(32);
    runToHalt(cpu);
    expect(cpu.read(0x11e)).toBe(30);
    expect(cpu.read(STKPTR)).toBe(0x80 | 31);
  });

  test('without STVREN, pushes past 31 are lost, and the stack pointer stays at 31', () => {
    const { cpu } = recursion(40);
    runToHalt(cpu);
    expect(cpu.read(0x127)).toBe(0x80 | 31);
    expect(cpu.returnStack).toHaveLength(31);
  });

  test('with STVREN, the 31st push resets the chip, keeping STKFUL', () => {
    const { cpu } = load(' movlw 0x55\n movwf 0x30\n rcall sub\nsub:\n incf 0x20, f\n rcall sub');
    while (cpu.read(0x20) < 30) cpu.step();
    expect([cpu.pc, cpu.returnStack.length]).toEqual([8, 30]);
    cpu.step();
    expect(cpu.pc).toBe(0);
    expect(cpu.read(STKPTR)).toBe(0x80);
    expect(cpu.read(0x30)).toBe(0x55);
  });

  test('popping the empty stack sets STKUNF: without STVREN, RETURN goes to 0; with it, the chip resets', () => {
    const noReset = load(' bsf 0x20, 0\n return', (program) => (program.config[6] &= ~0x01)).cpu;
    noReset.pc = 0;
    noReset.step();
    noReset.step();
    expect([noReset.pc, noReset.read(STKPTR)]).toEqual([0, 0x40]);

    const reset = load(' movlw 0x80\n movwf rcon\n return').cpu;
    for (let i = 0; i < 3; i++) reset.step();
    expect([reset.pc, reset.read(STKPTR), reset.read(RCON) & 0x80]).toEqual([0, 0x40, 0]);
  });

  test('STKFUL and STKUNF can be cleared but not set', () => {
    const { cpu } = run(' setf stkptr\n movlw 0x40\n movwf stkptr', (cpu) => (cpu.data[STKPTR] = 0xc0));
    expect(cpu.read(STKPTR)).toBe(0x40);
  });
});

describe('table reads (section 6.0)', () => {
  test('TBLRD*+ reads program memory a byte at a time, low byte of each word first', () => {
    const source = [
      ' movlw upper(data)\n movwf tblptru',
      ' movlw high(data)\n movwf tblptrh',
      ' movlw low(data)\n movwf tblptrl',
      ' lfsr 0, 0x40',
      ' movlw 5',
      'loop:',
      ' tblrd*+',
      ' movff tablat, postinc0',
      ' decfsz wreg',
      ' bra loop',
      ' bra end',
      'data:',
      ' db 0x11, 0x22, 0x33',
      ' dw 0x5544',
      'end:',
    ].join('\n');
    const { cpu, labels } = run(source);
    expect([0x40, 0x41, 0x42, 0x43, 0x44].map((address) => cpu.read(address))).toEqual([0x11, 0x22, 0x33, 0x00, 0x44]);
    expect(cpu.read(0xff6)).toBe((labels.data + 5) & 0xff);
  });

  test('TBLRD* stays, TBLRD*- moves back after, TBLRD+* moves on before; each takes 2 cycles', () => {
    const { cpu } = run(' movlw 2\n movwf tblptrl\n tblrd*\n movff tablat, 0x20\n tblrd*-\n tblrd+*\n movff tablat, 0x21');
    expect([cpu.read(0x20), cpu.read(0x21), cpu.read(0xff6)]).toEqual([0xf6, 0xf6, 2]); // the low byte of MOVWF TBLPTRL, at 2
    expect(cycles(cpu)).toBe(1 + 1 + 2 + 2 + 2 + 2 + 2);
  });

  test('TBLPTR reaches the configuration bytes and the device ID', () => {
    const { cpu } = run(' movlw 0x30\n movwf tblptru\n movlw 6\n movwf tblptrl\n tblrd*\n movff tablat, 0x20\n movlw 0x3f\n movwf tblptru\n setf tblptrh\n setf tblptrl\n tblrd*-\n movff tablat, 0x21\n tblrd*\n movff tablat, 0x22');
    expect([cpu.read(0x20), cpu.read(0x21), cpu.read(0x22)]).toEqual([0x85, 0x12, 0x00]);
  });

  test('TBLWT moves TBLPTR, and leaves program memory as it is', () => {
    const { cpu } = run(' setf tablat\n tblwt*+\n tblwt+*');
    expect([cpu.read(0xff6), cpu.program[0], cpu.read(TABLAT)]).toEqual([2, 0xf5, 0xff]); // SETF TABLAT's low byte
  });
});

describe('interrupts (section 9.0)', () => {
  /** A program with a high-priority routine at 0x08 and a low-priority one at 0x18, each logging through FSR2. */
  const program = (main: string, high = ' retfie fast', low = ' retfie') =>
    load(
      [
        ' org 0\n bra main',
        ' org 8\n movlw 0x11\n movwf postinc2',
        high,
        ' org 0x18\n movlw 0x22\n movwf postinc2',
        low,
        'main:\n lfsr 2, 0x100',
        main,
        ' bra $',
      ].join('\n'),
    );

  /** The bytes the routines logged through FSR2, from 0x100. */
  const logged = (cpu: Pic18Cpu) => {
    const end = (cpu.read(0xfda) << 8) | cpu.read(0xfd9);
    return Array.from({ length: end - 0x100 }, (_, index) => cpu.read(0x100 + index));
  };

  test('without priorities, a flag the program sets calls 0x08, clearing GIE; RETFIE FAST restores W, STATUS and BSR', () => {
    const { cpu } = program(
      ' movlb 3\n bsf intcon, tmr0ie\n bsf intcon, gie\n movlw 0x5a\n bsf status, n\n bsf intcon, tmr0if\n movwf 0x20',
      ' bcf intcon, tmr0if\n clrf status\n movlb 7\n retfie fast',
    );
    while (cpu.pc !== 8) cpu.step();
    expect(cpu.read(INTCON) & 0x80).toBe(0);
    expect(cpu.returnStack).toHaveLength(1);
    runToHalt(cpu);
    expect(logged(cpu)).toEqual([0x11]);
    expect([cpu.w, cpu.read(0x20), cpu.read(BSR), flags(cpu)]).toEqual([0x5a, 0x5a, 3, 'N']);
    expect(cpu.read(INTCON)).toBe(0xa0);
  });

  test('with priorities, a low-priority interrupt calls 0x18, clearing GIEL; a high-priority one interrupts it', () => {
    const { cpu } = program(
      ' bsf rcon, ipen\n bcf intcon2, tmr0ip\n movlw 0xe8\n movwf intcon\n bsf intcon, tmr0if\n nop',
      ' bcf intcon, rbif\n retfie fast',
      ' bsf intcon, rbif\n movlw 0x33\n movwf postinc2\n bcf intcon, tmr0if\n retfie',
    );
    while (cpu.pc !== 0x18) cpu.step();
    expect(cpu.read(INTCON) & 0xc0).toBe(0x80);
    runToHalt(cpu);
    expect(logged(cpu)).toEqual([0x22, 0x11, 0x33]);
    expect(cpu.read(INTCON)).toBe(0xe8);
  });

  test('a low-priority interrupt waits for the high-priority routine to return', () => {
    const { cpu } = program(
      ' bsf rcon, ipen\n bcf intcon2, tmr0ip\n movlw 0xe8\n movwf intcon\n bsf intcon, rbif\n nop',
      ' bsf intcon, tmr0if\n bcf intcon, rbif\n retfie fast',
      ' bcf intcon, tmr0if\n retfie',
    );
    runToHalt(cpu);
    expect(logged(cpu)).toEqual([0x11, 0x22]);
  });

  test('without priorities, a peripheral interrupt also needs PEIE', () => {
    const { cpu } = program(
      ' bsf pie1, tmr1ie\n bsf pir1, tmr1if\n bsf intcon, gie\n nop\n movlw 1\n movwf 0x20\n bsf intcon, peie\n nop',
      ' bcf pir1, tmr1if\n retfie fast',
    );
    runToHalt(cpu);
    expect(logged(cpu)).toEqual([0x11]);
    expect(cpu.read(0x20)).toBe(1);
  });

  test('with priorities, GIEL allows only the low-priority peripheral interrupts', () => {
    const { cpu } = program(
      ' bsf rcon, ipen\n bcf ipr1, tmr2ip\n bsf pie1, tmr2ie\n bsf pir1, tmr2if\n bsf intcon, gieh\n nop\n bsf pie1, tmr1ie\n bsf pir1, tmr1if\n nop\n bsf intcon, giel\n nop',
      ' bcf pir1, tmr1if\n retfie fast',
      ' bcf pir1, tmr2if\n retfie',
    );
    runToHalt(cpu);
    expect(logged(cpu)).toEqual([0x11, 0x22]);
    expect(cpu.read(PIR1)).toBe(0);
    expect(cpu.read(IPR1)).toBe(0xfd);
    expect(cpu.read(PIE1)).toBe(0x03);
  });

  test('a flag MOVFF sets waits for the next instruction; a flag a peripheral set waits only for MOVFF itself', () => {
    const own = program(' movlw 0xa4\n movff wreg, intcon\n bsf 0x20, 0', ' bcf intcon, tmr0if\n retfie');
    while (own.cpu.pc !== 8) own.cpu.step();
    expect(own.cpu.read(0x20)).toBe(1);

    const { cpu, labels } = program(' bsf intcon, tmr0ie\n bsf intcon, gie\n nop\nmove:\n movff 0x20, 0x21\n bsf 0x20, 0', ' bcf intcon, tmr0if\n retfie');
    // A peripheral sets TMR0IF while the NOP runs.
    cpu.peripherals.push({ tick: () => void (cpu.pc === labels.move && (cpu.data[INTCON] |= 0x04)), reset: () => {} });
    while (cpu.pc !== 8) cpu.step();
    expect(cpu.read(0x20)).toBe(0);
    expect(cpu.returnStack).toEqual([labels.move + 4]);
  });

  test('nothing happens without GIE, or without the enable bit', () => {
    const { cpu } = program(' bsf intcon, tmr0ie\n bsf intcon, tmr0if\n bcf intcon, tmr0ie\n bsf intcon, gie\n nop');
    runToHalt(cpu);
    expect(logged(cpu)).toEqual([]);
  });
});

describe('SLEEP and resets', () => {
  test('SLEEP clears PD and sets TO, and the chip sleeps until an enabled flag wakes it, going on after SLEEP', () => {
    const { cpu } = load(' bsf intcon, int0ie\n sleep\n bsf 0x20, 0\n bra $');
    cpu.data[RCON] &= ~0x08;
    for (let i = 0; i < 2; i++) cpu.step();
    expect(cpu.sleeping).toBe(true);
    expect(cpu.idle).toBe(false);
    expect(cpu.read(RCON) & 0x0c).toBe(0x08);
    for (let i = 0; i < 10; i++) cpu.step();
    expect(cpu.pc).toBe(4);
    expect(cycles(cpu)).toBe(12);
    cpu.data[INTCON] |= 0x02;
    cpu.step();
    cpu.step();
    expect([cpu.sleeping, cpu.read(0x20)]).toEqual([false, 1]);
  });

  test('woken with GIE set, the chip runs the instruction after SLEEP, then calls the vector', () => {
    const { cpu } = load(' bra main\n org 8\n bra $\nmain:\n bsf intcon, int0ie\n bsf intcon, gie\n sleep\n bsf 0x20, 0\n bra $');
    for (let i = 0; i < 6; i++) cpu.step();
    cpu.data[INTCON] |= 0x02;
    cpu.step();
    cpu.step();
    expect([cpu.read(0x20), cpu.pc]).toEqual([1, 8]);
  });

  test('SLEEP with an interrupt flag already enabled runs as a NOP; with IDLEN, it enters Idle mode', () => {
    const { cpu } = load(' bsf intcon, rbie\n bsf intcon, rbif\n sleep\n bcf intcon, rbie\n bsf osccon, idlen\n sleep\n bra $');
    for (let i = 0; i < 3; i++) cpu.step();
    expect([cpu.sleeping, cpu.read(RCON) & 0x04]).toEqual([false, 0x04]);
    for (let i = 0; i < 3; i++) cpu.step();
    expect([cpu.sleeping, cpu.idle, cpu.read(OSCCON) & 0x80]).toEqual([true, true, 0x80]);
  });

  test('RESET starts again at 0, clearing RI and putting the core registers back (Table 4-4)', () => {
    const { cpu } = run(' bsf 0x20, 0\n btfsc 0x20, 1\n bra $\n bsf 0x20, 1\n movlb 5\n lfsr 2, 0x123\n bsf rcon, ipen\n movlw 0x1c\n movwf intcon\n push\n movlw 9\n reset');
    expect(cpu.read(0x20)).toBe(0x03);
    expect([cpu.read(BSR), cpu.read(0xfda), cpu.read(0xfd9), cpu.read(INTCON), cpu.read(STKPTR)]).toEqual([0, 0, 0x23, 0x00, 0]);
    expect([cpu.w, cpu.read(RCON)]).toEqual([9, 0x4c]);
    expect([cpu.read(INTCON2), cpu.read(PIR1), cpu.read(IPR1)]).toEqual([0xf5, 0, 0xff]);
  });

  test('the watchdog resets a running chip, clearing TO, and wakes a sleeping one, which goes on after SLEEP', () => {
    const { cpu } = load(' sleep\n bsf 0x20, 0\n bra $');
    cpu.step();
    cpu.watchdogTimeout();
    expect([cpu.sleeping, cpu.read(RCON) & 0x0c]).toEqual([false, 0]);
    cpu.step();
    expect(cpu.read(0x20)).toBe(1);
    cpu.data[RCON] |= 0x0c;
    cpu.watchdogTimeout();
    expect([cpu.pc, cpu.read(RCON) & 0x0c]).toEqual([0, 0x04]);
  });
});

describe('hooks for peripherals', () => {
  test('a read hook supplies the value; a write hook sees the new and old values and can keep it from being stored', () => {
    const { cpu } = run(' movf 0xfc4, w\n movwf 0x20\n movlw 0x0f\n movwf 0xfc2\n movwf 0xfc3', (cpu) => {
      cpu.readHooks[0xfc4] = () => 0x1ab;
      cpu.writeHooks[0xfc2] = (value, old) => void cpu.write(0x21, old ^ value);
      cpu.writeHooks[0xfc3] = () => true;
      cpu.data[0xfc2] = 0xf0;
    });
    expect([cpu.read(0x20), cpu.read(0xfc2), cpu.read(0x21), cpu.read(0xfc3)]).toEqual([0xab, 0x0f, 0xff, 0]);
  });

  test('MOVWF, CLRF and SETF only write; instructions that change a register read it first', () => {
    let reads = 0;
    run(' movwf 0x20\n clrf 0x20\n setf 0x20\n incf 0x20, f\n bsf 0x20, 0\n movf 0x20, w', (cpu) => {
      cpu.readHooks[0x20] = () => {
        reads++;
        return cpu.data[0x20];
      };
    });
    expect(reads).toBe(3);
  });

  test('hooks see the program’s accesses to unimplemented addresses, which still read 0 without one', () => {
    const written: number[] = [];
    const { cpu } = run(' movlw 7\n movwf 0xf85\n movf 0xf86, w', (cpu) => {
      cpu.writeHooks[0xf85] = (value) => void written.push(value);
    });
    expect([written, cpu.w]).toEqual([[7], 0]);
  });

  test('peek shows a register without running its read hook or loading PCLATH', () => {
    const { cpu } = load(' org 0x1234\n nop');
    cpu.pc = 0x1234;
    cpu.readHooks[0x20] = () => {
      throw new Error('read');
    };
    expect([cpu.peek(0x20), cpu.peek(0xff9), cpu.read(PCLATH)]).toEqual([0, 0x34, 0]);
  });
});

test('power-on values (Table 4-4): PC 0, RCON 01-1 1100, INTCON2 and INTCON3 with priorities high', () => {
  const { cpu } = load('');
  expect([cpu.pc, cpu.read(RCON), cpu.read(INTCON), cpu.read(INTCON2), cpu.read(0xff0), cpu.read(STKPTR)]).toEqual([
    0, 0x5c, 0, 0xf5, 0xc0, 0,
  ]);
  expect([cpu.read(IPR1), cpu.read(0xfa2), cpu.read(OSCCON), cpu.read(WREG)]).toEqual([0xff, 0xff, 0x40, 0]);
});

test('a program that turns on the extended instruction set is refused', () => {
  expect(() => load('', (program) => (program.config[6] |= 0x40))).toThrow('extended instruction set');
});
