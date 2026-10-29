import { describe, expect, test } from 'vitest';
import { PIC16F877A } from './chips';
import { FSR, INTCON, PCLATH, PicCpu, STATUS } from './picCpu';
import { ERASED } from './picHex';
import { assemble } from './testAssembler';

// Section, table and figure numbers are from the PIC16F87XA datasheet (DS39582B).

const FLAGS = { C: 0x01, DC: 0x02, Z: 0x04 };
const TO_PD = 0x18;
const GIE = 0x80;
const PEIE = 0x40;
const TMR0IE = 0x20;
const TMR0IF = 0x04;
const PIR1 = 0x0c;
const PIE1 = 0x8c;

function load(source: string) {
  const { words, labels } = assemble(source);
  return { cpu: new PicCpu(PIC16F877A, { words, config: ERASED }), labels };
}

function loadWords(...program: number[]) {
  const words = new Uint16Array(PIC16F877A.programWords).fill(ERASED);
  words.set(program);
  return new PicCpu(PIC16F877A, { words, config: ERASED });
}

/** Runs until the next instruction is a `goto $`. */
function runToHalt(cpu: PicCpu, limit = 10_000) {
  for (let i = 0; i < limit; i++) {
    if (cpu.program[cpu.pc] === (0x2800 | (cpu.pc & 0x7ff))) return;
    cpu.step();
  }
  throw new Error('The program never reached goto $');
}

/** Assembles `source`, lets `setup` set registers, and runs it to the end. */
function run(source: string, setup?: (cpu: PicCpu) => void) {
  const loaded = load(`${source}\n goto $`);
  setup?.(loaded.cpu);
  runToHalt(loaded.cpu);
  return loaded;
}

/** STATUS bits written as names, such as "C DC Z". */
function flagBits(names: string): number {
  return names
    .split(' ')
    .filter(Boolean)
    .reduce((bits, name) => bits | FLAGS[name as keyof typeof FLAGS], 0);
}

/** The flags set in STATUS, such as "C DC Z". */
function flags(cpu: PicCpu): string {
  const status = cpu.read(STATUS);
  return (['C', 'DC', 'Z'] as const).filter((name) => status & FLAGS[name]).join(' ');
}

describe('instructions', () => {
  // [instruction, W, register 0x20, flags before, W after, flags after]
  test.each([
    // C is a carry and DC a carry out of bit 3 (Register 2-1).
    ['addwf 0x20, w', 0x01, 0x0f, '', 0x10, 'DC'],
    ['addwf 0x20, w', 0x01, 0xff, '', 0x00, 'C DC Z'],
    ['addwf 0x20, w', 0x80, 0x80, '', 0x00, 'C Z'],
    ['addwf 0x20, w', 0x34, 0x12, 'C DC Z', 0x46, ''],
    ['addlw 0x15', 0x10, 0, 'C DC Z', 0x25, ''],
    ['addlw 0x08', 0x08, 0, '', 0x10, 'DC'],
    // In subtraction they mean "no borrow".
    ['subwf 0x20, w', 0x03, 0x05, '', 0x02, 'C DC'],
    ['subwf 0x20, w', 0x05, 0x03, 'C DC Z', 0xfe, ''],
    ['subwf 0x20, w', 0x05, 0x05, '', 0x00, 'C DC Z'],
    ['subwf 0x20, w', 0x01, 0x10, '', 0x0f, 'C'],
    ['subwf 0x20, w', 0x00, 0x07, '', 0x07, 'C DC'],
    ['sublw 0x02', 0x01, 0, '', 0x01, 'C DC'],
    ['sublw 0x02', 0x02, 0, '', 0x00, 'C DC Z'],
    ['sublw 0x02', 0x03, 0, 'C DC Z', 0xff, ''],
    // Logic, moves and counting set only Z.
    ['andwf 0x20, w', 0xf0, 0x0f, 'C DC', 0x00, 'C DC Z'],
    ['andlw 0x0f', 0x3c, 0, 'Z', 0x0c, ''],
    ['iorwf 0x20, w', 0x00, 0x00, '', 0x00, 'Z'],
    ['iorlw 0x0f', 0x30, 0, 'C DC Z', 0x3f, 'C DC'],
    ['xorwf 0x20, w', 0xff, 0xff, '', 0x00, 'Z'],
    ['xorlw 0xff', 0x0f, 0, 'Z', 0xf0, ''],
    ['comf 0x20, w', 0, 0xff, '', 0x00, 'Z'],
    ['comf 0x20, w', 0, 0x0f, 'Z', 0xf0, ''],
    ['decf 0x20, w', 0, 0x01, '', 0x00, 'Z'],
    ['decf 0x20, w', 0, 0x00, 'Z', 0xff, ''],
    ['incf 0x20, w', 0, 0xff, '', 0x00, 'Z'],
    ['incf 0x20, w', 0, 0x7f, 'C DC Z', 0x80, 'C DC'],
    ['movf 0x20, w', 0x55, 0x00, '', 0x00, 'Z'],
    ['movf 0x20, w', 0x55, 0x80, 'Z', 0x80, ''],
    ['clrw', 0x55, 0, '', 0x00, 'Z'],
    // Rotates go through C and change nothing else.
    ['rlf 0x20, w', 0, 0x81, '', 0x02, 'C'],
    ['rlf 0x20, w', 0, 0x01, 'C', 0x03, ''],
    ['rlf 0x20, w', 0, 0x00, 'C Z', 0x01, 'Z'],
    ['rrf 0x20, w', 0, 0x81, '', 0x40, 'C'],
    ['rrf 0x20, w', 0, 0x02, 'C', 0x81, ''],
    ['rrf 0x20, w', 0, 0x00, '', 0x00, ''],
    // These change no flags.
    ['swapf 0x20, w', 0, 0xa5, '', 0x5a, ''],
    ['swapf 0x20, w', 0, 0x00, 'C DC', 0x00, 'C DC'],
    ['movlw 0x00', 0x55, 0, '', 0x00, ''],
    ['nop', 0x55, 0, 'C DC Z', 0x55, 'C DC Z'],
  ])('%s with W = %i, f = %i, flags "%s" → W = %i, flags "%s"', (source, w, f, before, result, after) => {
    const { cpu } = load(source);
    cpu.w = w;
    cpu.write(0x20, f);
    cpu.write(STATUS, flagBits(before));
    cpu.step();
    expect(cpu.w).toBe(result);
    expect(flags(cpu)).toBe(after);
    expect(cpu.read(0x20)).toBe(f);
  });

  test('d = 1 puts the result back in the register and leaves W alone', () => {
    const results = [
      ['addwf 0x20, f', 0x13],
      ['subwf 0x20, f', 0x0d],
      ['andwf 0x20, f', 0x00],
      ['iorwf 0x20, f', 0x13],
      ['xorwf 0x20, f', 0x13],
      ['comf 0x20, f', 0xef],
      ['decf 0x20, f', 0x0f],
      ['incf 0x20, f', 0x11],
      ['movf 0x20, f', 0x10],
      ['rlf 0x20, f', 0x20],
      ['rrf 0x20, f', 0x08],
      ['swapf 0x20, f', 0x01],
      ['decfsz 0x20, f', 0x0f],
      ['incfsz 0x20, f', 0x11],
    ] as const;
    for (const [source, result] of results) {
      const { cpu } = load(source);
      cpu.w = 0x03;
      cpu.write(0x20, 0x10);
      cpu.step();
      expect([source, cpu.read(0x20), cpu.w]).toEqual([source, result, 0x03]);
    }
  });

  test('MOVWF, CLRF, BSF and BCF', () => {
    const { cpu } = run(`
          movlw 0xf0
          movwf 0x20
          bsf 0x20, 0
          bcf 0x20, 7
          movlw 0x77
          movwf 0x21
          clrf 0x21`);
    expect(cpu.read(0x20)).toBe(0x71);
    expect(cpu.read(0x21)).toBe(0x00);
    expect(flags(cpu)).toBe('Z');
  });

  // [instruction, register 0x20, skips]
  test.each([
    ['btfsc 0x20, 3', 0x00, true],
    ['btfsc 0x20, 3', 0x08, false],
    ['btfss 0x20, 3', 0x08, true],
    ['btfss 0x20, 3', 0xf7, false],
    ['decfsz 0x20, f', 0x01, true],
    ['decfsz 0x20, f', 0x02, false],
    ['incfsz 0x20, f', 0xff, true],
    ['incfsz 0x20, f', 0x00, false],
  ])('%s with f = %i skips: %s', (source, f, skips) => {
    const { cpu } = load(`${source}\n movlw 1\n movlw 2`);
    cpu.write(0x20, f);
    cpu.step();
    // A skip runs the next instruction as a NOP, so it takes two cycles (Table 15-2, note 3).
    expect(cpu.pc).toBe(skips ? 2 : 1);
    expect(cpu.cycles).toBe(skips ? 8 : 4);
    expect(flags(cpu)).toBe('');
    cpu.step();
    expect(cpu.w).toBe(skips ? 2 : 1);
  });

  test('a DECFSZ loop runs its count, taking the cycles Table 15-2 gives', () => {
    const { cpu } = run(`
          movlw 10
          movwf 0x20
          clrf 0x21
    loop: incf 0x21, f
          decfsz 0x20, f
          goto loop`);
    expect(cpu.read(0x21)).toBe(10);
    // 3 set-up cycles, then 4 a turn but 3 in the last: INCF, DECFSZ and GOTO (2), or a skip (2) at the end.
    expect(cpu.cycles).toBe(4 * (3 + 10 * 4 - 1));
  });

  test('SLEEP clears PD and sets TO, and the chip sleeps until an enabled interrupt flag wakes it', () => {
    const { cpu } = load('sleep\n incf 0x20, f\n clrwdt');
    cpu.step();
    expect(cpu.read(STATUS) & TO_PD).toBe(0x10);
    expect(cpu.sleeping).toBe(true);
    cpu.step();
    cpu.step();
    expect(cpu.read(0x20)).toBe(0);
    expect(cpu.cycles).toBe(3 * 4);
    // GIE is clear, so the chip wakes and goes on after SLEEP (section 14.14.1).
    cpu.write(INTCON, TMR0IE | TMR0IF);
    cpu.step();
    expect(cpu.sleeping).toBe(false);
    expect(cpu.read(0x20)).toBe(1);
    cpu.step();
    expect(cpu.read(STATUS) & TO_PD).toBe(0x18);
  });

  test('woken with GIE set, the chip runs the instruction after SLEEP, then calls 0x0004', () => {
    const { cpu } = load('sleep\n incf 0x20, f\n incf 0x21, f');
    cpu.step();
    cpu.write(INTCON, GIE | TMR0IE | TMR0IF);
    cpu.step();
    expect(cpu.read(0x20)).toBe(1);
    expect(cpu.pc).toBe(4);
    expect(cpu.read(0x21)).toBe(0);
  });

  test('SLEEP with an interrupt flag already enabled runs as a NOP (section 14.14.2)', () => {
    const { cpu } = load('sleep\n incf 0x20, f');
    cpu.write(INTCON, TMR0IE | TMR0IF);
    cpu.step();
    expect(cpu.sleeping).toBe(false);
    expect(cpu.read(STATUS) & TO_PD).toBe(0x18);
    cpu.step();
    expect(cpu.read(0x20)).toBe(1);
  });

  test('bits Table 15-2 marks as don’t-care can be anything', () => {
    // [word, the same instruction with those bits clear]
    const pairs = [
      [0x3f15, 'addlw 0x15'],
      [0x3d02, 'sublw 0x02'],
      [0x3155, 'movlw 0x55'],
      [0x3255, 'movlw 0x55'],
      [0x3355, 'movlw 0x55'],
      [0x3555, 'retlw 0x55'],
      [0x3755, 'retlw 0x55'],
      [0x017f, 'clrw'],
      [0x0020, 'nop'],
      [0x0060, 'nop'],
    ] as const;
    for (const [word, source] of pairs) {
      const state = (cpu: PicCpu) => {
        cpu.w = 0x07;
        cpu.step();
        return [cpu.w, cpu.read(STATUS), cpu.pc, cpu.cycles];
      };
      expect([source, ...state(loadWords(word))]).toEqual([source, ...state(load(source).cpu)]);
    }
  });
});

describe('STATUS as a destination (section 2.2.2.1)', () => {
  test('CLRF STATUS leaves 000u u1uu', () => {
    const { cpu } = run('movlw 0xff\n movwf STATUS\n clrf STATUS');
    expect(cpu.read(STATUS)).toBe(0b0001_1111);
  });

  test('TO and PD cannot be written', () => {
    const { cpu } = run('movlw 0x00\n movwf STATUS');
    expect(cpu.read(STATUS)).toBe(TO_PD);
  });

  test('MOVWF, BSF, BCF and SWAPF write C, DC and Z', () => {
    const { cpu } = run('movlw 0x07\n movwf STATUS\n bcf STATUS, DC');
    expect(flags(cpu)).toBe('C Z');
    // 0x1C swapped is 0xC1: C set and Z cleared, as well as IRP and RP1.
    const swapped = run('movlw 0x04\n movwf STATUS\n swapf STATUS, f');
    expect(swapped.cpu.read(STATUS)).toBe(0xc1 | TO_PD);
  });

  test('an instruction that sets flags writes only the upper bits; the flags come from its result', () => {
    // 0x18 + 0x21 = 0x39: RP0 is written, but C comes from the addition (no carry), not from bit 0 of the sum.
    const { cpu } = run('movlw 0x21\n addwf STATUS, f');
    expect(cpu.read(STATUS)).toBe(0x20 | TO_PD);
  });
});

describe('data memory', () => {
  test('RP1:RP0 select one of 4 banks of general purpose registers', () => {
    const { cpu } = run(`
          movlw 0x11
          movwf 0x20        ; bank 0
          bsf STATUS, RP0
          movlw 0x22
          movwf 0x20        ; bank 1: 0xA0
          bsf STATUS, RP1
          movlw 0x44
          movwf 0x20        ; bank 3: 0x1A0
          bcf STATUS, RP0
          movlw 0x33
          movwf 0x20        ; bank 2: 0x120
          movf 0x20, w`);
    expect([cpu.read(0x20), cpu.read(0xa0), cpu.read(0x120), cpu.read(0x1a0)]).toEqual([0x11, 0x22, 0x33, 0x44]);
    expect(cpu.w).toBe(0x33);
  });

  test('INDF, PCL, STATUS, FSR, PCLATH and INTCON are the same register in every bank', () => {
    const { cpu } = run(`
          bsf STATUS, RP0
          bsf STATUS, RP1
          movlw 0x42
          movwf FSR         ; 0x184
          movlw 0x03
          movwf PCLATH      ; 0x18A
          movlw 0x07
          movwf INTCON      ; 0x18B
          movf PCL, w       ; at address 8`);
    for (const bank of [0, 0x80, 0x100, 0x180]) {
      expect(cpu.read(bank + FSR)).toBe(0x42);
      expect(cpu.read(bank + PCLATH)).toBe(0x03);
      expect(cpu.read(bank + INTCON)).toBe(0x07);
      expect(cpu.read(bank + STATUS)).toBe(0x60 | TO_PD);
      expect(cpu.read(bank + 0x02)).toBe(9); // PCL: the next instruction's address
    }
    expect(cpu.w).toBe(9);
  });

  test('the last 16 bytes of every bank are common RAM', () => {
    const { cpu } = load('nop');
    cpu.write(0x170, 0x5a);
    cpu.write(0x1ff, 0xa5);
    for (const bank of [0, 0x80, 0x100, 0x180]) {
      expect(cpu.read(bank + 0x70)).toBe(0x5a);
      expect(cpu.read(bank + 0x7f)).toBe(0xa5);
    }
    expect(cpu.data[0x70]).toBe(0x5a);
  });

  test('TMR0 and PORTB repeat in bank 2, OPTION_REG and TRISB in bank 3', () => {
    const { cpu } = load('nop');
    const pairs = [
      [0x01, 0x101],
      [0x06, 0x106],
      [0x81, 0x181],
      [0x86, 0x186],
    ];
    pairs.forEach(([address, mirror], value) => {
      cpu.write(mirror, value + 1);
      expect(cpu.read(address)).toBe(value + 1);
    });
  });

  test('unimplemented addresses read as 0 and ignore writes', () => {
    const { cpu } = load('nop');
    cpu.write(0x05, 0x3f); // PORTA
    for (const address of [0x8f, 0x90, 0x95, 0x97, 0x9a, 0x9b, 0x105, 0x107, 0x109, 0x185, 0x189]) {
      cpu.write(address, 0xff);
      expect(cpu.read(address)).toBe(0);
    }
    expect(cpu.read(0x05)).toBe(0x3f);
  });

  test('PCLATH keeps 5 bits', () => {
    const { cpu } = load('nop');
    cpu.write(PCLATH, 0xff);
    expect(cpu.read(PCLATH)).toBe(0x1f);
  });

  test('read and write take 9-bit data addresses', () => {
    const { cpu } = load('nop');
    expect(() => cpu.read(0x200)).toThrow(RangeError);
    expect(() => cpu.write(-1, 0)).toThrow(RangeError);
  });
});

describe('indirect addressing (section 2.5)', () => {
  test('Example 2-2 clears 0x20–0x2F through INDF', () => {
    const { cpu } = run(`
          movlw 0x20      ; initialize pointer
          movwf FSR       ; to RAM
    next: clrf INDF       ; clear INDF register
          incf FSR, f     ; inc pointer
          btfss FSR, 4    ; all done?
          goto next       ; no clear next`, (cpu) => cpu.data.fill(0xaa, 0x1f, 0x31));
    expect([...cpu.data.subarray(0x20, 0x30)]).toEqual(new Array(16).fill(0));
    expect([cpu.read(0x1f), cpu.read(0x30)]).toEqual([0xaa, 0xaa]);
  });

  test('IRP picks banks 2 and 3, whatever RP1:RP0 select', () => {
    const { cpu } = run(`
          bsf STATUS, IRP
          movlw 0x20
          movwf FSR
          movlw 0x5a
          movwf INDF      ; 0x120
          movlw 0xa0
          movwf FSR
          movlw 0xa5
          movwf INDF      ; 0x1A0
          bcf STATUS, IRP
          movlw 0x20
          movwf FSR
          movlw 0x77
          movwf INDF      ; 0x20
          bsf STATUS, RP1
          bsf STATUS, IRP
          incf INDF, f    ; 0x120 again`);
    expect([cpu.read(0x20), cpu.read(0xa0), cpu.read(0x120), cpu.read(0x1a0)]).toEqual([0x77, 0, 0x5b, 0xa5]);
  });

  test('FSR can point at a special register in another bank', () => {
    const { cpu } = run('movlw 0x83\n movwf FSR\n movlw 0x20\n iorwf INDF, f'); // STATUS through 0x83
    expect(cpu.read(STATUS) & 0x60).toBe(0x20);
  });

  test('INDF reached through FSR reads 0 and ignores writes, though flags change', () => {
    const { cpu } = run('movlw 0x80\n movwf FSR\n movlw 0x55\n movwf INDF\n movf INDF, w');
    expect(cpu.w).toBe(0);
    expect(flags(cpu)).toBe('Z');
    expect(cpu.read(FSR)).toBe(0x80);
    const cleared = run('movlw 0\n movwf FSR\n clrf INDF');
    expect(flags(cleared.cpu)).toBe('Z');
    expect(cleared.cpu.read(FSR)).toBe(0);
  });
});

describe('program flow', () => {
  test('CALL and RETURN', () => {
    const { cpu } = run(`
          call sub
          movwf 0x20
          goto $
    sub:  movlw 7
          return`);
    expect(cpu.read(0x20)).toBe(7);
  });

  /** Code in which main calls level1, which calls level2, … down to level`depth`. */
  function nestedCalls(depth: number): string {
    const lines = ['call level1', 'movlw 0xaa', 'goto $'];
    for (let level = 1; level < depth; level++) lines.push(`level${level}: call level${level + 1}`, 'return');
    lines.push(`level${depth}: return`);
    return lines.join('\n');
  }

  test('the stack holds 8 return addresses', () => {
    const { cpu } = load(nestedCalls(8));
    runToHalt(cpu);
    expect([cpu.pc, cpu.w]).toEqual([2, 0xaa]);
  });

  test('a ninth CALL overwrites the first return address (section 2.3.2)', () => {
    const { cpu, labels } = load(nestedCalls(9));
    for (let i = 0; i < 9 + 9; i++) cpu.step();
    // The ninth RETURN pops what the ninth CALL pushed instead of address 1.
    expect(cpu.pc).toBe(labels.level8 + 1);
  });

  test('GOTO takes PC<12:11> from PCLATH<4:3> and ignores its other bits', () => {
    const source = 'movwf PCLATH\n goto far\n org 0x900\n far: nop';
    const pages = [
      [0x00, 0x100],
      [0x08, 0x900],
      [0x0f, 0x900],
      [0x10, 0x1100],
      [0x18, 0x1900],
    ];
    for (const [pclath, target] of pages) {
      const { cpu } = load(source);
      cpu.w = pclath;
      cpu.step();
      cpu.step();
      expect([pclath, cpu.pc]).toEqual([pclath, target]);
    }
  });

  test('Example 2-1: a call to page 1 from page 0 returns with the whole PC, leaving PCLATH', () => {
    const { cpu } = run(`
            goto start
            org 0x500
    start:  bcf PCLATH, 4
            bsf PCLATH, 3   ; select page 1 (800h-FFFh)
            call sub1_p1
            movwf 0x20
            goto $
            org 0x900
   sub1_p1: movlw 0x42
            return`);
    expect(cpu.pc).toBe(0x504);
    expect(cpu.read(0x20)).toBe(0x42);
    expect(cpu.read(PCLATH)).toBe(0x08);
  });

  test('a RETLW table through ADDWF PCL', () => {
    const { cpu } = run(`
          movlw 2
          call table
          movwf 0x20
          goto $
   table: addwf PCL, f
          retlw 0x10
          retlw 0x11
          retlw 0x12
          retlw 0x13`);
    expect(cpu.read(0x20)).toBe(0x12);
  });

  test('a table in page 3: CALL uses PCLATH<4:3>, the write to PCL all of PCLATH<4:0>', () => {
    const { cpu } = run(`
          movlw high(table)
          movwf PCLATH
          movlw 3
          call table
          movwf 0x20
          goto $
          org 0x1a00
   table: addwf PCL, f
          retlw 0x30
          retlw 0x31
          retlw 0x32
          retlw 0x33`);
    expect(cpu.read(0x20)).toBe(0x33);
  });

  test('a computed goto across a 256-word boundary needs PCLATH’s low bits set', () => {
    const source = (fixPclath: string) => `
          movlw 2
          movwf 0x21
          call lookup
          movwf 0x20
          goto $
  lookup: movlw high(entries)
          movwf PCLATH
          movlw low(entries)
          addwf 0x21, w
          ${fixPclath}
          movwf PCL
          org 0xfe
 entries: retlw 0x40
          retlw 0x41
          retlw 0x42      ; at 0x100
          retlw 0x43`;
    const { cpu } = run(source('btfsc STATUS, C\n incf PCLATH, f'));
    expect(cpu.read(0x20)).toBe(0x42);
    expect(cpu.read(PCLATH)).toBe(0x01);
    // Without the carry into PCLATH, PCL wraps to 0x00 and the jump lands at 0x000, the program's start.
    const { cpu: wrong } = load(source('nop\n nop'));
    for (let i = 0; i < 10; i++) wrong.step();
    expect(wrong.pc).toBe(0x000);
  });

  test('the PC wraps from 0x1FFF to 0x0000', () => {
    const { cpu } = load('movlw 1\n org 0x1fff\n nop');
    cpu.pc = 0x1fff;
    cpu.step();
    expect(cpu.pc).toBe(0);
    cpu.step();
    expect(cpu.w).toBe(1);
  });

  test('erased program memory (0x3FFF) runs as ADDLW 0xFF', () => {
    const { cpu } = load('movlw 1');
    cpu.step();
    cpu.step();
    expect(cpu.w).toBe(0x00);
    expect(flags(cpu)).toBe('C DC Z');
  });
});

describe('cycles', () => {
  // [instruction, instruction cycles]: one is 4 oscillator cycles (section 15.0).
  test.each([
    ['nop', 1],
    ['movlw 1', 1],
    ['addwf 0x20, f', 1],
    ['bsf 0x20, 0', 1],
    ['sleep', 1],
    ['clrwdt', 1],
    ['goto $ + 1', 2],
    ['call $ + 1', 2],
    ['return', 2],
    ['retlw 0', 2],
    ['retfie', 2],
    ['btfsc STATUS, Z', 2],
    ['btfss STATUS, Z', 1],
    ['movwf PCL', 2],
    ['addwf PCL, f', 2],
    ['clrf PCL', 2],
    ['bsf PCL, 0', 2],
    ['addwf PCL, w', 1],
  ])('%s takes %i', (source, cycles) => {
    const { cpu } = load(source);
    cpu.step();
    expect(cpu.cycles).toBe(cycles * 4);
  });
});

describe('interrupts', () => {
  const program = `
          goto main
          org 4
          bcf INTCON, TMR0IF    ; interrupt service routine
          retfie
    main: bsf INTCON, TMR0IE
          bsf INTCON, GIE
          movlw 1
          movlw 2
          goto $`;

  function started() {
    const { cpu, labels } = load(program);
    for (let i = 0; i < 3; i++) cpu.step();
    return { cpu, next: labels.main + 2 };
  }

  test('a flag set by a peripheral lets one more instruction run, then calls 0x0004 with GIE cleared', () => {
    const { cpu, next } = started();
    const cycles = cpu.cycles;
    cpu.data[INTCON] |= TMR0IF; // as Timer0 will, between instructions
    cpu.step();
    expect(cpu.w).toBe(1);
    expect(cpu.pc).toBe(0x0004);
    expect(cpu.read(INTCON) & GIE).toBe(0);
    // Figure 14-12: the next instruction runs, then two cycles pass before the routine's first instruction.
    expect(cpu.cycles - cycles).toBe(3 * 4);
    cpu.step();
    cpu.step();
    expect(cpu.pc).toBe(next + 1);
    expect(cpu.read(INTCON)).toBe(GIE | TMR0IE);
    cpu.step();
    expect(cpu.w).toBe(2);
  });

  test('a flag the program sets calls 0x0004 straight after that instruction', () => {
    const { cpu, labels } = load(`${program}
 org 0x40
 set: bsf INTCON, TMR0IF
 movlw 3`);
    for (let i = 0; i < 3; i++) cpu.step();
    cpu.pc = labels.set;
    cpu.step();
    const cycles = cpu.cycles;
    cpu.step();
    expect(cpu.pc).toBe(0x0004);
    expect(cpu.w).toBe(0);
    expect(cpu.cycles - cycles).toBe(2 * 4);
  });

  test('a flag left set calls the routine again right after RETFIE', () => {
    const { cpu } = load('org 4\n retfie');
    cpu.write(INTCON, GIE | TMR0IE | TMR0IF);
    cpu.step();
    cpu.step();
    expect(cpu.read(INTCON) & GIE).toBe(GIE);
    cpu.step();
    expect(cpu.pc).toBe(0x0004);
  });

  test('nothing happens without GIE or the enable bit', () => {
    for (const intcon of [TMR0IE | TMR0IF, GIE | TMR0IF]) {
      const { cpu } = load('nop\n nop');
      cpu.write(INTCON, intcon);
      cpu.step();
      expect(cpu.pc).toBe(1);
    }
  });

  test('peripheral interrupts also need PEIE', () => {
    const { cpu } = load('nop\n nop');
    cpu.write(PIE1, 0x01); // TMR1IE
    cpu.data[PIR1] |= 0x01; // TMR1IF
    cpu.write(INTCON, GIE);
    cpu.step();
    expect(cpu.pc).toBe(1);
    cpu.write(INTCON, GIE | PEIE);
    cpu.step();
    expect(cpu.pc).toBe(0x0004);
  });
});

describe('hooks for peripherals', () => {
  test('a read hook supplies the value at every address of its register', () => {
    const { cpu } = load('movf PORTB, w\n bsf STATUS, RP1\n movf PORTB, w');
    const reads: number[] = [];
    cpu.readHooks[0x06] = (address) => {
      reads.push(address);
      return 0x5a + reads.length;
    };
    cpu.step();
    expect(cpu.w).toBe(0x5b);
    cpu.step();
    cpu.step(); // reads 0x106
    expect(cpu.w).toBe(0x5c);
    expect(reads).toEqual([0x06, 0x06]);
  });

  test('a write hook sees the new and old values, and can keep the value from being stored', () => {
    const { cpu } = load('movlw 0x0f\n movwf PORTB\n movlw 0xf0\n movwf PORTB');
    const writes: number[][] = [];
    cpu.writeHooks[0x06] = (value, oldValue, address) => {
      writes.push([value, oldValue, address]);
      return writes.length === 2;
    };
    for (let i = 0; i < 4; i++) cpu.step();
    expect(writes).toEqual([
      [0x0f, 0x00, 0x06],
      [0xf0, 0x0f, 0x06],
    ]);
    expect(cpu.data[0x06]).toBe(0x0f);
  });

  test('BSF works on the value read, such as the pins rather than the latch (Table 15-2, note 1)', () => {
    const { cpu } = load('bsf PORTB, 7');
    cpu.data[0x06] = 0x01; // the latch drives RB0 high, but something pulls the pin low
    cpu.readHooks[0x06] = () => 0x00;
    cpu.step();
    expect(cpu.data[0x06]).toBe(0x80);
  });

  test('instructions that only write a register read it first (section 15.1)', () => {
    const { cpu } = load('clrf PORTB\n movwf PORTB');
    let reads = 0;
    cpu.readHooks[0x06] = () => reads++;
    cpu.step();
    cpu.step();
    expect(reads).toBe(2);
  });
});

test('power-on values: PC 0, STATUS 0001 1xxx, PCLATH and INTCON 0 (Table 2-1)', () => {
  const { cpu } = load('nop');
  expect([cpu.pc, cpu.read(STATUS), cpu.read(PCLATH), cpu.read(INTCON), cpu.cycles]).toEqual([0, 0x18, 0, 0, 0]);
});
