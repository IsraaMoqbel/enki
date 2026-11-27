// Programs that run on Enki's PIC simulator and on the simulator in MPLAB X, to check that both end the same way
// (roadmap week 10). `npm run pic-comparison` runs them in MPLAB X and records how each ends in
// firmware/pic-comparison/mplab.json; comparison.test.ts checks that Enki ends the same way.
//
// Each program is source for ../testAssembler. It ends at the label `done`, with W saved in the last byte of common
// RAM (0x7F), because W isn't in data memory. Programs stay away from SLEEP, which never ends with nothing to wake the
// chip, and from the peripherals that come in week 12 (ADC, CCP, serial port, I2C). Pins are read with nothing
// connected, which MPLAB X reads as 0.

import type { Stimulus } from './stimulus';

export interface ComparisonProgram {
  name: string;
  source: string;
  /** Voltages on the analog pins, for the comparators. */
  stimulus?: Stimulus;
  /** Why MPLAB X ends this program differently from Enki, when the datasheet says Enki is right. */
  mplabDiffers?: string;
}

/** Where every program ends. A program can also `goto finish`. */
const END = `
finish:
 movwf 0x7f
done:
 goto $`;

function program(name: string, main: string, after = ''): ComparisonProgram {
  return { name, source: `${main}\n${END}\n${after}` };
}

function hex(value: number): string {
  return `0x${value.toString(16).padStart(2, '0')}`;
}

type Lines = string | Lines[];

/** Joins lines given as nested lists. */
function lines(...parts: Lines[]): string {
  const result: string[] = [];
  const add = (part: Lines) => (typeof part === 'string' ? result.push(part) : part.forEach(add));
  parts.forEach(add);
  return result.join('\n');
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

/** Sets or clears C, DC and Z with bit instructions, which change no flags themselves. */
function setFlags(on: boolean): string[] {
  const op = on ? 'bsf' : 'bcf';
  return [` ${op} status, c`, ` ${op} status, dc`, ` ${op} status, z`];
}

function selectBank(bank: number): string[] {
  return [` ${bank & 1 ? 'bsf' : 'bcf'} status, rp0`, ` ${bank & 2 ? 'bsf' : 'bcf'} status, rp1`];
}

/** Writes `value` where FSR points and moves FSR on: a log of what ran, in order. */
function log(value: number): string[] {
  return [` movlw ${hex(value)}`, ' movwf indf', ' incf fsr, f'];
}

/** In common RAM, so it's the same register in every bank. */
const SCRATCH = 0x70;

// W and register values whose results between them set and clear every flag: zero, a carry out of bit 7 and out of
// bit 3, a borrow, and a change of sign.
const OPERANDS: [w: number, f: number][] = [
  [0x00, 0x00],
  [0x01, 0x0f],
  [0x01, 0xff],
  [0x80, 0x80],
  [0x01, 0x7f],
  [0x02, 0x01],
  [0x10, 0x10],
  [0x0f, 0xf0],
  [0xaa, 0x55],
];

/**
 * A byte-oriented instruction on each pair of OPERANDS, with the flags set before every other one. Each case stores
 * 4 bytes: W, the register and STATUS (nibbles swapped, as SWAPF changes no flags), and whether the next instruction
 * ran (a DECFSZ or INCFSZ that reaches 0 skips it).
 */
function byteOperation(mnemonic: string, operands: 'fd' | 'f' | 'none'): ComparisonProgram {
  const destinations = operands === 'fd' ? [', w', ', f'] : [''];
  const cases = destinations.flatMap((destination) => OPERANDS.map(([w, f]) => ({ w, f, destination })));
  return program(
    mnemonic,
    lines(
      cases.map(({ w, f, destination }, index) => {
        const slot = 0x20 + index * 4;
        return [
          ` clrf ${hex(slot + 3)}`,
          ` movlw ${hex(f)}`,
          ` movwf ${hex(SCRATCH)}`,
          setFlags(index % 2 === 1),
          ` movlw ${hex(w)}`,
          operands === 'none' ? ` ${mnemonic}` : ` ${mnemonic} ${hex(SCRATCH)}${destination}`,
          ` bsf ${hex(slot + 3)}, 0`,
          ` movwf ${hex(slot)}`,
          ` swapf ${hex(SCRATCH)}, w`,
          ` movwf ${hex(slot + 1)}`,
          ' swapf status, w',
          ` movwf ${hex(slot + 2)}`,
        ];
      }),
    ),
  );
}

/** A literal instruction on each pair of OPERANDS; each case stores W and STATUS (nibbles swapped). */
function literalOperation(mnemonic: string): ComparisonProgram {
  return program(
    mnemonic,
    lines(
      OPERANDS.map(([w, k], index) => [
        setFlags(index % 2 === 1),
        ` movlw ${hex(w)}`,
        ` ${mnemonic} ${hex(k)}`,
        ` movwf ${hex(0x20 + index * 2)}`,
        ' swapf status, w',
        ` movwf ${hex(0x21 + index * 2)}`,
      ]),
    ),
  );
}

/**
 * Instructions with STATUS as their register. A write to STATUS can change the bank, so W, STATUS and whether the
 * next instruction ran go to common RAM first; then the bank goes back to 0 and they are stored, 3 bytes per case.
 */
function statusProgram(name: string, cases: string[][]): ComparisonProgram {
  return program(
    name,
    lines(
      cases.map((instructions, index) => {
        const slot = 0x20 + index * 3;
        return [
          ' clrf 0x72',
          setFlags(index % 2 === 1),
          instructions.map((instruction) => ` ${instruction}`),
          ' bsf 0x72, 0',
          ' movwf 0x70',
          ' swapf status, w',
          ' movwf 0x71',
          selectBank(0),
          ' bcf status, irp',
          [0, 1, 2].map((offset) => [` movf ${hex(0x70 + offset)}, w`, ` movwf ${hex(slot + offset)}`]),
        ];
      }),
    ),
  );
}

/** Calls nested `depth` deep, each level logging when it starts and when its call returns. */
function nestedCalls(name: string, depth: number): ComparisonProgram {
  const levels = range(depth).map((index) => {
    const level = index + 1;
    const deepest = level === depth;
    return [
      `level${level}:`,
      log(level),
      deepest ? [] : [` call level${level + 1}`],
      // With more levels than the stack's 8 places, the return from level 1 comes back here a second time.
      depth > 8 && level === depth - 1 ? [' incf 0x70, f', ' btfsc 0x70, 1', ' goto finish'] : [],
      deepest ? [] : log(0x80 | level),
      ' return',
    ];
  });
  return program(name, lines(' movlw 0x40', ' movwf fsr', ' call level1', log(0xff)), lines(levels));
}

/** Calls `table`, which jumps by W into a list of RETLWs, for each index in `indexes`. */
function tableCalls(indexes: number[], pclath: (index: number) => number): string[][] {
  return indexes.map((index) => [
    ` movlw ${hex(pclath(index))}`,
    ' movwf pclath',
    ` movlw ${index}`,
    ' call table',
    ` movwf ${hex(0x20 + index)}`,
  ]);
}

function table(address: number, entries: number): string {
  return lines(` org ${hex(address)}`, 'table:', ' addwf pcl, f', range(entries).map((i) => ` retlw ${hex(0x11 * (i + 1))}`));
}

/**
 * A program with an interrupt routine at 0x0004, which saves W and STATUS, runs `routine`, and restores them. Main
 * starts with FSR at 0x40, for `log`.
 */
function interrupts(name: string, main: Lines[], routine: Lines[], after: Lines[] = []): ComparisonProgram {
  return program(
    name,
    lines(
      ' org 0',
      ' goto main',
      ' org 4',
      [' movwf 0x7d', ' swapf status, w', ' movwf 0x7c'],
      routine,
      [' swapf 0x7c, w', ' movwf status', ' swapf 0x7d, f', ' swapf 0x7d, w'],
      ' retfie',
      'main:',
      ' movlw 0x40',
      ' movwf fsr',
      main,
    ),
    lines(after),
  );
}

/** A small seeded random number generator (mulberry32), so the random programs are the same every time. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FD = ['addwf', 'andwf', 'comf', 'decf', 'decfsz', 'incf', 'incfsz', 'iorwf', 'movf', 'rlf', 'rrf', 'subwf', 'swapf', 'xorwf'];
const BIT = ['bcf', 'bsf', 'btfsc', 'btfss'];
const LITERAL = ['addlw', 'andlw', 'iorlw', 'movlw', 'sublw', 'xorlw'];

/**
 * 40 random instructions on 8 registers, some of them through INDF, without jumps. Odd seeds run in bank 1. Skips
 * skip whatever comes next, and the program ends with a NOP so the last one has something to skip.
 */
function randomProgram(seed: number): ComparisonProgram {
  const random = seeded(seed);
  const below = (count: number) => Math.floor(random() * count);
  const pick = (items: string[]) => items[below(items.length)];
  const byte = () => hex(below(0x100));
  const bank = seed % 2;
  const register = () => (random() < 0.15 ? 'indf' : hex(0x20 + below(8)));
  const pointer = () => [` movlw ${hex(bank * 0x80 + 0x20 + below(8))}`, ' movwf fsr'];
  const instruction = (): string[] => {
    const kind = random();
    if (kind < 0.5) return [` ${pick(FD)} ${register()}, ${pick(['w', 'f'])}`];
    if (kind < 0.65) return [` ${pick(BIT)} ${register()}, ${below(8)}`];
    if (kind < 0.85) return [` ${pick(LITERAL)} ${byte()}`];
    if (kind < 0.95) {
      const mnemonic = pick(['clrf', 'movwf', 'clrw']);
      return [mnemonic === 'clrw' ? ' clrw' : ` ${mnemonic} ${register()}`];
    }
    return pointer();
  };
  return program(
    `random ${seed}`,
    lines(
      bank ? ' bsf status, rp0' : [],
      range(8).map((index) => [` movlw ${byte()}`, ` movwf ${hex(0x20 + index)}`]),
      pointer(),
      ['c', 'dc', 'z'].map((flag) => ` ${random() < 0.5 ? 'bsf' : 'bcf'} status, ${flag}`),
      ` movlw ${byte()}`,
      range(40).map(instruction),
      ' nop',
    ),
  );
}

const INSTRUCTIONS = [
  ...FD.map((mnemonic) => byteOperation(mnemonic, 'fd')),
  byteOperation('clrf', 'f'),
  byteOperation('movwf', 'f'),
  byteOperation('clrw', 'none'),
  ...LITERAL.map(literalOperation),
  program(
    'bsf and bcf',
    lines(
      range(8).map((bit) => [
        ` bsf ${hex(0x20 + bit)}, ${bit}`,
        ' movlw 0xff',
        ` movwf ${hex(0x28 + bit)}`,
        ` bcf ${hex(0x28 + bit)}, ${bit}`,
      ]),
    ),
  ),
  program(
    'btfsc and btfss',
    lines(
      ' movlw 0x5a',
      ` movwf ${hex(SCRATCH)}`,
      range(8).map((bit) => [
        ` btfsc ${hex(SCRATCH)}, ${bit}`,
        ` bsf ${hex(0x20 + bit)}, 0`,
        ` btfss ${hex(SCRATCH)}, ${bit}`,
        ` bsf ${hex(0x20 + bit)}, 1`,
      ]),
    ),
  ),
  program('clrwdt and nop', lines(' clrwdt', ' swapf status, w', ' movwf 0x20', ' nop', ' nop')),
];

// Section 2.2.2.1: TO and PD can't be written, and an instruction that sets Z, DC or C can't write those bits.
const STATUS_DESTINATION = [
  statusProgram('STATUS as a destination: moves and bits', [
    ['clrf status'],
    ['movlw 0xff', 'movwf status'],
    ['movlw 0x00', 'movwf status'],
    ['movlw 0x07', 'movwf status'],
    ['movlw 0x18', 'movwf status'],
    ['swapf status, f'],
    ['swapf status, w'],
    ['bcf status, to'],
    ['bcf status, pd'],
    ['bsf status, irp'],
  ]),
  statusProgram('STATUS as a destination: arithmetic', [
    ['movlw 0x01', 'addwf status, f'],
    ['movlw 0xfc', 'addwf status, f'],
    ['movlw 0x01', 'addwf status, w'],
    ['movlw 0x01', 'subwf status, f'],
    ['movlw 0x20', 'subwf status, f'],
    ['incf status, f'],
    ['decf status, f'],
    ['comf status, f'],
    ['rrf status, f'],
    ['rlf status, f'],
    ['movlw 0x0f', 'andwf status, f'],
    ['movlw 0xe0', 'iorwf status, f'],
    ['movlw 0xff', 'xorwf status, f'],
    ['movf status, f'],
    ['decfsz status, f'],
    ['incfsz status, f'],
  ]),
];

// Figure 2-3: the register file map.
const BANKS = [
  program(
    'general purpose registers in each bank',
    lines(
      range(4).map((bank) => [
        selectBank(bank),
        ` movlw ${hex(bank * 0x10 + 1)}`,
        ' movwf 0x20',
        ` movlw ${hex(bank * 0x10 + 2)}`,
        ' movwf 0x6f',
        ' incf 0x45, f',
        ' incf 0x45, f',
        // Banks 2 and 3 have 16 more, from 0x110 and 0x190.
        bank >= 2 ? [' movwf 0x10', ' decf 0x1f, f'] : [],
      ]),
      selectBank(0),
    ),
  ),
  program(
    'core registers from every bank',
    lines(
      selectBank(1),
      [' movlw 0x31', ' movwf 0x04'],
      selectBank(2),
      [' movlw 0x05', ' movwf 0x0a'],
      selectBank(3),
      [' movlw 0x07', ' movwf 0x0b', ' bsf 0x03, 0', ' movf 0x02, w', ' movwf 0x70'],
      selectBank(2),
      [' movf 0x04, w', ' movwf 0x71'],
      selectBank(1),
      [' movf 0x0a, w', ' movwf 0x72', ' movf 0x0b, w', ' movwf 0x73'],
      selectBank(0),
    ),
  ),
  program(
    'common RAM from every bank',
    lines(
      range(15).map((index) => [` movlw ${hex(0x10 + index)}`, ` movwf ${hex(0x70 + index)}`]),
      selectBank(1),
      range(5).map((index) => ` incf ${hex(0x70 + index)}, f`),
      selectBank(2),
      range(5).map((index) => ` decf ${hex(0x75 + index)}, f`),
      selectBank(3),
      range(5).map((index) => ` comf ${hex(0x7a + index)}, f`),
      selectBank(0),
    ),
  ),
  program(
    'unimplemented registers read as 0',
    lines(
      // What each read finds goes to common RAM, from `first` on.
      [
        { bank: 1, registers: [0x0f, 0x10, 0x15, 0x16, 0x17, 0x1a, 0x1b], first: 0x70 },
        { bank: 2, registers: [0x05, 0x07, 0x08, 0x09], first: 0x77 },
        { bank: 3, registers: [0x05, 0x07, 0x08, 0x09], first: 0x7b },
      ].map(({ bank, registers, first }) => [
        selectBank(bank),
        ' movlw 0xff',
        registers.map((register) => ` movwf ${hex(register)}`),
        registers.map((register, index) => [` movf ${hex(register)}, w`, ` movwf ${hex(first + index)}`]),
      ]),
      selectBank(0),
    ),
  ),
];

// Section 2.5: indirect addressing.
const INDIRECT = [
  program(
    'Example 2-2: clearing 0x20 to 0x2F through INDF',
    lines(
      [' movlw 0x20', ' movwf fsr', 'fill:', ' movf fsr, w', ' movwf indf', ' incf fsr, f', ' btfss fsr, 6', ' goto fill'],
      [' movlw 0x20', ' movwf fsr', 'next:', ' clrf indf', ' incf fsr, f', ' btfss fsr, 4', ' goto next'],
    ),
  ),
  program(
    'IRP and FSR reach banks 2 and 3',
    lines(
      ' bsf status, irp',
      [' movlw 0x10', ' movwf fsr', 'bank2:', ' movf fsr, w', ' movwf indf', ' incf fsr, f', ' btfss fsr, 5', ' goto bank2'],
      [' movlw 0x90', ' movwf fsr', 'bank3:', ' comf fsr, w', ' movwf indf', ' incf fsr, f', ' btfss fsr, 5', ' goto bank3'],
      // RP1:RP0 pick the bank for direct addresses only; IRP picks it for INDF.
      selectBank(3),
      [' movlw 0x25', ' movwf fsr', ' movlw 0x99', ' movwf indf'],
      ' bcf status, irp',
      [' movlw 0xa5', ' movwf fsr', ' movlw 0x77', ' movwf indf'],
      selectBank(0),
    ),
  ),
  program(
    'FSR pointing at special registers',
    lines(
      [' movlw 0x0a', ' movwf fsr', ' movlw 0x03', ' movwf indf'],
      [' movlw 0x83', ' movwf fsr', ' bsf indf, 0'],
      [' movlw 0x8c', ' movwf fsr', ' bsf indf, 0'],
      [' movlw 0x02', ' movwf fsr', ' movf indf, w', ' movwf 0x20'],
      [' movlw 0x04', ' movwf fsr', ' movf indf, w', ' movwf 0x21', ' incf indf, f', ' movf fsr, w', ' movwf 0x22'],
      ' clrf pclath',
    ),
  ),
  program(
    'INDF through INDF reads 0',
    lines(
      [' clrf fsr', ' movlw 0x55', ' movwf indf'],
      [' movf indf, w', ' movwf 0x20', ' swapf status, w', ' movwf 0x21'],
      [' incf indf, w', ' movwf 0x22', ' swapf status, w', ' movwf 0x23'],
      [' movlw 0x80', ' movwf fsr', ' comf indf, f', ' swapf status, w', ' movwf 0x24'],
      [' bsf status, irp', ' clrf fsr', ' decf indf, w', ' movwf 0x25', ' bcf status, irp'],
    ),
  ),
];

// Sections 2.3 and 2.4: the stack, PCL and PCLATH.
const PROGRAM_FLOW = [
  nestedCalls('calls nested 8 deep', 8),
  {
    ...nestedCalls('a ninth nested call overwrites the first return address', 9),
    mplabDiffers:
      'The datasheet says the stack is a circular buffer, so a ninth CALL overwrites the first return address ' +
      '(section 2.3.2). MPLAB X v6.35 drops the ninth return address instead: the return from level 9 goes back to main.',
  },
  program('a RETLW table through ADDWF PCL', lines(tableCalls(range(8), () => 0)), table(0x40, 8)),
  // The table starts at 0xFC, so later entries are past 0x100 and need PCLATH = 1.
  program(
    'a computed goto across a 256-word boundary',
    lines(tableCalls(range(8), (index) => (0xfd + index) >> 8), ' clrf pclath'),
    table(0xfc, 8),
  ),
  program(
    'calls and gotos into pages 1, 2 and 3',
    lines(
      [1, 2, 3].map((page) => [` movlw high(page${page})`, ' movwf pclath', ` call page${page}`, ` movwf ${hex(0x1f + page)}`]),
      [' movf pclath, w', ' movwf 0x23'],
      [' movlw high(away)', ' movwf pclath', ' goto away'],
      'back:',
      [' movf pclath, w', ' movwf 0x24'],
    ),
    lines(
      [' org 0x800', 'page1:', ' incf 0x25, f', ' retlw 0x01'],
      [' org 0x1000', 'page2:', ' incf 0x26, f', ' retlw 0x02'],
      [' org 0x1800', 'page3:', ' incf 0x27, f', ' retlw 0x03'],
      ['away:', ' incf 0x28, f', ' clrf pclath', ' goto back'],
    ),
  ),
  program('a RETLW table in page 3', lines(tableCalls(range(4), () => 0x1f), ' clrf pclath'), table(0x1f00, 4)),
  // The second time through, the program has wrapped round from 0x1FFF.
  program(
    'the PC wraps from 0x1FFF to 0x0000',
    lines(
      [' clrf pclath', ' btfsc 0x70, 0', ' goto wrapped', ' bsf 0x70, 0'],
      [' movlw 0x18', ' movwf pclath', ' goto top'],
      'wrapped:',
      ' incf 0x20, f',
    ),
    lines(' org 0x1ffe', 'top:', ' incf 0x21, f', ' incf 0x22, f'),
  ),
  // Erased words are 0x3FFF, which is ADDLW 0xFF.
  program(
    'erased program memory runs as ADDLW 0xFF',
    lines(' movlw 0x01', ' goto erased', 'back:', ' movwf 0x20', ' swapf status, w', ' movwf 0x21'),
    lines(' org 0x100', 'erased:', ' org 0x104', ' goto back'),
  ),
  program(
    'skips over GOTO and CALL',
    lines(
      [' clrf 0x70', ' btfsc 0x70, 0', ' goto finish', ' btfss 0x70, 0', ' call sub'],
      [' bsf 0x70, 1', ' btfss 0x70, 1', ' call sub', ' btfsc 0x70, 1', ' incf 0x20, f'],
      [' movlw 10', ' movwf 0x21', 'count:', ' incf 0x22, f', ' decfsz 0x21, f', ' goto count'],
      [' movlw 0xf0', ' movwf 0x23', 'up:', ' incf 0x24, f', ' incfsz 0x23, f', ' goto up'],
    ),
    lines('sub:', ' incf 0x25, f', ' return'),
  ),
  program(
    'a nested DECFSZ delay',
    lines(' movlw 3', ' movwf 0x20', 'outer:', ' clrf 0x21', 'inner:', ' decfsz 0x21, f', ' goto inner', ' decfsz 0x20, f', ' goto outer'),
  ),
];

// Section 14.11 and Figure 14-10: interrupts. Flags set by the program request an interrupt as a peripheral would.
const INTERRUPTS = [
  ...(
    [
      ['TMR0IF', 'tmr0if', 0xa0],
      ['INTF', 'intf', 0x90],
      ['RBIF', 'rbif', 0x88],
    ] as const
  ).map(([flag, bit, intcon]) =>
    interrupts(
      `${flag} set by the program calls 0x0004`,
      [` movlw ${hex(intcon)}`, ' movwf intcon', log(1), ` bsf intcon, ${bit}`, log(2), log(3)],
      [log(0xe0), ` bcf intcon, ${bit}`],
    ),
  ),
  interrupts(
    'peripheral interrupts also need PEIE',
    [
      [' bsf status, rp0', ' bsf pie1, 0', ' bcf status, rp0', ' bsf intcon, gie'],
      [log(1), ' bsf pir1, 0', log(2), ' bsf intcon, peie', log(3), log(4)],
    ],
    [log(0xe0), ' bcf pir1, 0'],
  ),
  interrupts(
    'setting GIE with a flag already waiting',
    [' movlw 0x24', ' movwf intcon', log(1), ' bsf intcon, gie', log(2), log(3)],
    [log(0xe0), ' bcf intcon, tmr0if'],
  ),
  interrupts(
    'a flag left set calls the routine again after RETFIE',
    [' movlw 0xa0', ' movwf intcon', ' bsf intcon, tmr0if', log(1), log(2)],
    [' incf 0x70, f', log(0xe0), ' movlw 3', ' subwf 0x70, w', ' btfsc status, z', ' bcf intcon, tmr0if'],
  ),
  interrupts(
    'saving W, STATUS and PCLATH when interrupted in bank 1',
    [
      [' bsf status, rp0', ' movlw 0x08', ' movwf pclath', ' movlw 0x7f', ' addlw 0x01', ' movwf 0x20'],
      [' movlw 0xa0', ' movwf intcon', ' movlw 0x42', ' bsf intcon, tmr0if'],
      [' movwf 0x21', ' swapf status, w', ' movwf 0x22', ' movf pclath, w', ' movwf 0x23', ' bcf status, rp0', ' clrf pclath'],
    ],
    [
      [' movf pclath, w', ' movwf 0x7b', ' clrf pclath', ' bcf status, rp0'],
      [' movlw 0x99', ' movwf 0x30', ' bcf intcon, tmr0if'],
      [' movf 0x7b, w', ' movwf pclath'],
    ],
  ),
  interrupts(
    'GIE is clear in the routine and RETFIE sets it',
    [
      [' movlw 0xa0', ' movwf intcon', ' bsf intcon, tmr0if', ' movf intcon, w', ' movwf 0x20'],
      [' bcf intcon, gie', ' bsf intcon, tmr0if', ' movf intcon, w', ' movwf 0x23', ' bcf intcon, tmr0if'],
    ],
    [' movf intcon, w', ' movwf 0x21', ' bcf intcon, tmr0if', ' movf intcon, w', ' movwf 0x22'],
  ),
  interrupts(
    'an interrupt inside a subroutine',
    [' movlw 0xa0', ' movwf intcon', log(1), ' call sub', log(2)],
    [log(0xe0), ' bcf intcon, tmr0if'],
    ['sub:', log(0x10), ' bsf intcon, tmr0if', log(0x11), ' return'],
  ),
  interrupts(
    'an interrupt flagged just before a CALL',
    [' movlw 0xa0', ' movwf intcon', log(1), ' bsf intcon, tmr0if', ' call sub', log(2)],
    [log(0xe0), ' bcf intcon, tmr0if'],
    ['sub:', log(0x10), ' return'],
  ),
  interrupts(
    'an interrupt flagged by MOVWF INTCON',
    [' movlw 0xa4', ' movwf intcon', log(1), log(2)],
    [log(0xe0), ' bcf intcon, tmr0if'],
  ),
];

/** Lines that run in bank 1 (for OPTION_REG, the TRIS registers, PIE1, PR2 and ADCON1), then go back to bank 0. */
function bank1(...instructions: string[]): string[] {
  return [' bsf status, rp0', ...instructions.map((instruction) => ` ${instruction}`), ' bcf status, rp0'];
}

/**
 * For each delay up to `delays`, runs `start`, waits that many instruction cycles and stores `register`: how it
 * changes, cycle by cycle, from `start`.
 */
function cycleByCycle(start: string[], register: string, delays: number): string[] {
  return range(delays).flatMap((delay) => [
    ...start,
    ...range(delay).map(() => ' nop'),
    ` movf ${register}, w`,
    ` movwf ${hex(0x20 + delay)}`,
  ]);
}

/** Counts in 0x20 until `bit` of `register` is set, then stores the registers `timers`. */
function waitForFlag(register: string, bit: string, timers: string[]): string[] {
  return [
    'wait:',
    ' incf 0x20, f',
    ` btfss ${register}, ${bit}`,
    ' goto wait',
    ...timers.flatMap((timer, index) => [` movf ${timer}, w`, ` movwf ${hex(0x21 + index)}`]),
  ];
}

/**
 * Counts in 0x20 while an interrupt routine logs the registers `logged`, runs `routine` and clears the timer's
 * `flag`, until it has run `times` times.
 */
function timerInterrupts(
  name: string,
  setup: Lines[],
  flag: string,
  logged: string[],
  { times = 3, routine = [] as string[] } = {},
): ComparisonProgram {
  const [register, bit] = flag.split('.');
  return interrupts(
    name,
    [
      setup,
      ['count:', ' incf 0x20, f', ` movlw ${hex(0x40 + logged.length * times)}`, ' subwf fsr, w'],
      [' btfss status, z', ' goto count'],
    ],
    [logged.map((timer) => [` movf ${timer}, w`, ' movwf indf', ' incf fsr, f']), routine, ` bcf ${register}, ${bit}`],
  );
}

// OPTION_REG (Register 2-2) with Timer0 counting instruction cycles: the prescaler given to the watchdog, so Timer0
// counts 1:1, or given to Timer0 at 1:2^(PS + 1).
const TIMER0_ALONE = 0x88;
const timer0Prescaler = (ps: number) => 0x80 | ps;

// Sections 4.0 to 7.0: the ports and timers, with nothing connected to the pins.
const PERIPHERALS = [
  program(
    'TMR0 holds still for two cycles after a write, then counts instruction cycles',
    lines(bank1(`movlw ${hex(TIMER0_ALONE)}`, 'movwf option_reg'), cycleByCycle([' clrf tmr0'], 'tmr0', 6)),
  ),
  ...[0, 1, 2].map((ps) =>
    program(
      `TMR0 with a 1:${2 << ps} prescaler, which a write clears`,
      lines(
        bank1(`movlw ${hex(timer0Prescaler(ps))}`, 'movwf option_reg'),
        // The NOPs leave the prescaler part-way, for the write to clear.
        cycleByCycle([' nop', ' nop', ' nop', ' clrf tmr0'], 'tmr0', 4 + (4 << ps)),
      ),
    ),
  ),
  program(
    'TMR0IF is set when TMR0 overflows',
    lines(
      bank1(`movlw ${hex(TIMER0_ALONE)}`, 'movwf option_reg'),
      [' movlw 0xf0', ' movwf tmr0', ' bcf intcon, tmr0if'],
      waitForFlag('intcon', 'tmr0if', ['tmr0']),
    ),
  ),
  timerInterrupts(
    'Timer0 interrupts with a 1:4 prescaler',
    [
      bank1(`movlw ${hex(timer0Prescaler(1))}`, 'movwf option_reg'),
      [' movlw 0xe0', ' movwf tmr0', ' movlw 0xa0', ' movwf intcon'],
    ],
    'intcon.tmr0if',
    ['tmr0', '0x20'],
  ),
  program(
    'TMR1 counts instruction cycles from a write',
    lines(' movlw 0x01', ' movwf t1con', cycleByCycle([' clrf tmr1l'], 'tmr1l', 5)),
  ),
  program(
    'TMR1 with a 1:8 prescaler, which a write to TMR1H clears',
    lines(' movlw 0x31', ' movwf t1con', cycleByCycle([' nop', ' nop', ' nop', ' clrf tmr1h', ' clrf tmr1l'], 'tmr1l', 20)),
  ),
  program(
    'TMR1IF is set when TMR1 overflows from FFFFh',
    lines(
      [' movlw 0xff', ' movwf tmr1h', ' movlw 0xe8', ' movwf tmr1l', ' movlw 0x01', ' movwf t1con'],
      waitForFlag('pir1', 'tmr1if', ['tmr1l', 'tmr1h']),
    ),
  ),
  timerInterrupts(
    'Timer1 interrupts with a 1:2 prescaler, reloaded by the routine',
    [
      bank1('bsf pie1, tmr1ie'),
      [' movlw 0xff', ' movwf tmr1h', ' movlw 0xd0', ' movwf tmr1l'],
      [' movlw 0x11', ' movwf t1con', ' movlw 0xc0', ' movwf intcon'],
    ],
    'pir1.tmr1if',
    ['tmr1l', 'tmr1h', '0x20'],
    { routine: [' movlw 0xff', ' movwf tmr1h'] },
  ),
  program(
    'TMR2 counts up to PR2, then starts again from 0',
    lines(
      bank1('movlw 3', 'movwf pr2'),
      [' movlw 0x04', ' movwf t2con'],
      cycleByCycle([' clrf tmr2'], 'tmr2', 10),
      [' movf pir1, w', ' movwf 0x30'],
    ),
  ),
  program(
    'TMR2IF comes from the postscaler',
    lines(
      bank1('movlw 9', 'movwf pr2'),
      // Postscaler 1:3, Timer2 on, prescaler 1:4.
      [' movlw 0x15', ' movwf t2con', ' bcf pir1, tmr2if'],
      waitForFlag('pir1', 'tmr2if', ['tmr2']),
    ),
  ),
  program(
    'TMR2 above PR2 counts on through FFh to 0',
    lines(
      bank1('movlw 0x10', 'movwf pr2'),
      [' movlw 0xf0', ' movwf tmr2', ' movlw 0x04', ' movwf t2con'],
      waitForFlag('pir1', 'tmr2if', ['tmr2']),
    ),
  ),
  program(
    'writing T2CON clears the prescaler',
    lines(
      bank1('movlw 0x40', 'movwf pr2'),
      [' movlw 0x06', ' movwf t2con'],
      cycleByCycle([' nop', ' nop', ' movlw 0x06', ' movwf t2con', ' clrf tmr2'], 'tmr2', 20),
    ),
  ),
  timerInterrupts(
    'Timer2 interrupts with a 1:16 prescaler and 1:2 postscaler',
    [bank1('movlw 2', 'movwf pr2', 'bsf pie1, tmr2ie'), [' movlw 0x0e', ' movwf t2con', ' movlw 0xc0', ' movwf intcon']],
    'pir1.tmr2if',
    ['tmr2', '0x20'],
  ),
  program(
    'outputs read back what they drive',
    lines(
      bank1('movlw 0x06', 'movwf adcon1', 'clrf trisa', 'clrf trisb', 'clrf trisc', 'clrf trisd', 'clrf trise'),
      // RA4 can only pull low; written high, it would float.
      [' movlw 0xef', ' movwf porta', ' movlw 0x5a', ' movwf portb', ' movlw 0xa5', ' movwf portc'],
      [' movlw 0x3c', ' movwf portd', ' movlw 0xff', ' movwf porte'],
      ['porta', 'portb', 'portc', 'portd', 'porte'].map((port, index) => [` movf ${port}, w`, ` movwf ${hex(0x20 + index)}`]),
    ),
  ),
  {
    ...program(
      'ADCON1 picks which of PORTA and PORTE read as analog',
      lines(
        bank1('clrf trisa', 'clrf trise'),
        [' movlw 0x2f', ' movwf porta', ' movlw 0x07', ' movwf porte'],
        range(16).map((pcfg) => [
          bank1(`movlw ${hex(pcfg)}`, 'movwf adcon1'),
          [' movf porta, w', ` movwf ${hex(0x20 + pcfg * 2)}`, ' movf porte, w', ` movwf ${hex(0x21 + pcfg * 2)}`],
        ]),
      ),
    ),
    mplabDiffers:
      'The datasheet keeps a port’s output latch apart from its analog setting (Figure 4-1), and leaves some pins ' +
      'digital in partly analog settings such as PCFG = 0100 (Register 11-2). MPLAB X v6.35 reads PORTA and PORTE as 0 ' +
      'once ADCON1 has made any of their pins analog, even after they are all digital again.',
  },
  program(
    'BSF on PORTA writes 0 to the latches of analog pins',
    lines(
      bank1('clrf trisa'),
      [' movlw 0x2f', ' movwf porta', ' bcf porta, 4'],
      bank1('movlw 0x06', 'movwf adcon1'),
      [' movf porta, w', ' movwf 0x20'],
    ),
  ),
  program(
    'TRIS registers keep only their own bits',
    lines(
      bank1(
        'movlw 0xff',
        ...['trisa', 'trisb', 'trisc', 'trisd', 'trise'].map((tris) => `movwf ${tris}`),
        ...['trisa', 'trise'].flatMap((tris, index) => [`movf ${tris}, w`, `movwf ${hex(0x20 + index)}`]),
        ...['trisa', 'trisb', 'trisc', 'trisd', 'trise'].map((tris) => `clrf ${tris}`),
      ),
    ),
  ),
  program(
    'PORTB’s pull-ups hold its inputs high',
    lines(bank1('bcf option_reg, rbpu', 'movlw 0x0f', 'movwf trisb'), [' clrf portb', ' movf portb, w', ' movwf 0x20']),
  ),
  program(
    'RB0 as an output sets INTF on the edge INTEDG picks',
    lines(
      bank1('bcf trisb, 0'),
      [' bcf intcon, intf', ' bsf portb, 0', ' movf intcon, w', ' movwf 0x20'],
      [' bcf intcon, intf', ' bcf portb, 0', ' movf intcon, w', ' movwf 0x21'],
    ),
  ),
  program(
    'RB4–RB7 set RBIF when they become inputs that differ from the last read of PORTB',
    lines(
      bank1('movlw 0x0f', 'movwf trisb'),
      [' movlw 0xf0', ' movwf portb', ' movf portb, w', ' bcf intcon, rbif', ' movf intcon, w', ' movwf 0x20'],
      bank1('movlw 0xff', 'movwf trisb'),
      [' movf intcon, w', ' movwf 0x21', ' movf portb, w', ' bcf intcon, rbif', ' movf intcon, w', ' movwf 0x22'],
    ),
  ),
];

// ADCON1 = 0000 1110: left justified, AN0 the only analog pin, ADCS2 clear.
const AN0_ONLY = bank1('movlw 0x0e', 'movwf adcon1');
// CCPR1 = 5 in special event mode, with Timer1 on at 1:2^prescale.
const specialEvent = (prescale: number) => [
  [' movlw 5', ' movwf ccpr1l', ' clrf ccpr1h', ' movlw 0x0b', ' movwf ccp1con'],
  [` movlw ${hex(0x01 | (prescale << 4))}`, ' movwf t1con'],
];
// CCPR1 = 6 in compare mode: RC2 an output, Timer1 on at 1:1.
const COMPARE_SETUP = [bank1('bcf trisc, 2'), [' movlw 6', ' movwf ccpr1l', ' clrf ccpr1h', ' movlw 0x01', ' movwf t1con']];
const RESTART_COMPARE = [' clrf ccp1con', ' movlw 0x08', ' movwf ccp1con'];
const RESTART_TIMER1 = [' clrf tmr1h', ' clrf tmr1l'];

// Sections 8.0 and 11.0: the A/D converter and the CCP modules. (MPLAB X doesn't simulate the USART's or the I2C
// controller's timing: it sends serial bytes at once, and never finishes an I2C start.)
const ANALOG_AND_CCP = [
  program(
    'GO clears 12 TAD after it is set, with TAD = 2 TOSC',
    lines(AN0_ONLY, [' movlw 0x01', ' movwf adcon0'], cycleByCycle([' bsf adcon0, go'], 'adcon0', 10)),
  ),
  program(
    'on its RC clock the A/D converts during SLEEP, and ADIF wakes the chip',
    lines(
      AN0_ONLY,
      inBank(1, 'bsf pie1, adie'),
      [' bsf intcon, peie', ' movlw 0xc1', ' movwf adcon0', ' bsf adcon0, go', ' sleep', ' incf 0x20, f'],
    ),
  ),
  program(
    'ADIF is set when a conversion ends',
    lines(AN0_ONLY, [' movlw 0x01', ' movwf adcon0'], cycleByCycle([' bcf pir1, adif', ' bsf adcon0, go'], 'pir1', 10)),
  ),
  program(
    'conversion times for each A/D clock',
    lines(
      // ADCS2 (ADCON1) and ADCS1:ADCS0 (ADCON0) for TOSC × 8, 32, 4, 16 and 64.
      [1, 2, 4, 5, 6].map((adcs, index) => [
        bank1(`movlw ${hex(0x0e | ((adcs & 4) << 4))}`, 'movwf adcon1'),
        [` movlw ${hex(0x01 | ((adcs & 3) << 6))}`, ' movwf adcon0', ' bsf adcon0, go'],
        [`wait${index}:`, ` incf ${hex(0x20 + index)}, f`, ' btfsc adcon0, go', ` goto wait${index}`],
      ]),
    ),
  ),
  timerInterrupts(
    'A/D interrupts, with a new conversion started by the routine',
    [
      bank1('movlw 0x0e', 'movwf adcon1', 'bsf pie1, adie'),
      [' movlw 0x81', ' movwf adcon0', ' movlw 0xc0', ' movwf intcon', ' bsf adcon0, go'],
    ],
    'pir1.adif',
    ['0x20'],
    { routine: [' bsf adcon0, go'] },
  ),
  // PWM with PR2 = 7 and no prescaler: an 8-cycle period, 3 of them high (duty 12). PORTC is read every other cycle,
  // starting on an even cycle and then on an odd one.
  ...[0, 1].map((offset) =>
    program(
      `PWM on RC2, read from PORTC from cycle ${offset}`,
      lines(
        bank1('bcf trisc, 2', 'movlw 7', 'movwf pr2'),
        [' movlw 3', ' movwf ccpr1l', ' movlw 0x0c', ' movwf ccp1con', ' movlw 0x04', ' movwf t2con'],
        range(offset).map(() => ' nop'),
        range(16).map((index) => [' movf portc, w', ` movwf ${hex(0x20 + index)}`]),
      ),
    ),
  ),
  program(
    'a new PWM duty cycle starts with the next period',
    lines(
      bank1('bcf trisc, 2', 'movlw 7', 'movwf pr2'),
      [' movlw 1', ' movwf ccpr1l', ' movlw 0x0c', ' movwf ccp1con', ' movlw 0x04', ' movwf t2con'],
      [' movlw 6', ' movwf ccpr1l'],
      range(12).map((index) => [' movf ccpr1h, w', ` movwf ${hex(0x20 + index)}`]),
    ),
  ),
  program(
    'compare mode sets RC2 when TMR1 reaches CCPR1',
    lines(COMPARE_SETUP, cycleByCycle([...RESTART_COMPARE, ...RESTART_TIMER1], 'portc', 10)),
  ),
  program(
    'compare mode sets CCP1IF when TMR1 reaches CCPR1',
    lines(COMPARE_SETUP, cycleByCycle([...RESTART_COMPARE, ' bcf pir1, ccp1if', ...RESTART_TIMER1], 'pir1', 10)),
  ),
  ...[0, 1].map((prescale) =>
    program(
      `a special event trigger resets TMR1 after CCPR1, with a 1:${1 << prescale} prescaler`,
      lines(specialEvent(prescale), cycleByCycle(RESTART_TIMER1, 'tmr1l', 12)),
    ),
  ),
  program(
    'a special event trigger sets CCP1IF',
    lines(specialEvent(0), cycleByCycle([...RESTART_TIMER1, ' bcf pir1, ccp1if'], 'pir1', 10)),
  ),
  ...(['adcon0', 'pir1'] as const).map((register) =>
    program(
      `CCP2’s special event trigger starts a conversion (${register === 'adcon0' ? 'GO' : 'ADIF'})`,
      lines(
        AN0_ONLY,
        [' movlw 0x01', ' movwf adcon0', ' movlw 5', ' movwf ccpr2l', ' clrf ccpr2h', ' movlw 0x0b', ' movwf ccp2con'],
        [' movlw 0x01', ' movwf t1con'],
        cycleByCycle([...(register === 'pir1' ? [' bcf pir1, adif'] : []), ...RESTART_TIMER1], register, 12),
      ),
    ),
  ),
  {
    ...program(
      'capture mode captures when the program writes RC2 as an output',
      lines(
        bank1('bcf trisc, 2'),
        [' bcf portc, 2', ' movlw 0x05', ' movwf ccp1con', ' movlw 0x01', ' movwf t1con', ' nop', ' nop', ' bsf portc, 2'],
        [' movf ccpr1l, w', ' movwf 0x20', ' movf ccpr1h, w', ' movwf 0x21'],
      ),
    ),
    mplabDiffers:
      'The datasheet says that with RC2 an output, a write to the port can cause a capture (section 8.1). MPLAB X ' +
      'v6.35 captures only edges that come from outside.',
  },
];

/** Selects bank `bank` for `instructions`, then bank 0 again. */
function inBank(bank: number, ...instructions: string[]): string[] {
  const select = (to: number) => [` ${to & 1 ? 'bsf' : 'bcf'} status, rp0`, ` ${to & 2 ? 'bsf' : 'bcf'} status, rp1`];
  return [...select(bank), ...instructions.map((instruction) => ` ${instruction}`), ...select(0)];
}

/** Sets EEADR and EEDATA, the address and byte for a write. */
const eepromByte = (address: number, value: number) =>
  inBank(2, `movlw ${hex(address)}`, 'movwf eeadr', `movlw ${hex(value)}`, 'movwf eedata');
/** Writes 55h and AAh to EECON2, with `between` after each, and sets WR: Example 3-2 without its GIE. */
const unlock = (between: { afterFirst?: string[]; beforeWr?: string[] } = {}) => [
  'movlw 0x55',
  'movwf eecon2',
  ...(between.afterFirst ?? []),
  'movlw 0xaa',
  'movwf eecon2',
  ...(between.beforeWr ?? []),
  'bsf eecon1, wr',
];
/** Starts writing EEDATA to EEADR. */
const EEPROM_WRITE = inBank(3, 'bcf eecon1, eepgd', 'bsf eecon1, wren', ...unlock());
/** Copies EECON1 to `to`, or only to W if `to` is -1. */
const eecon1To = (to: number) => [...inBank(3, 'movf eecon1, w'), ...(to < 0 ? [] : [` movwf ${hex(to)}`])];
/** Waits for WR to clear, counting in 0x20. */
const WAIT_FOR_WRITE = [
  'writing:',
  ' incf 0x20, f',
  ...eecon1To(-1),
  ' andlw 0x02',
  ' btfss status, z',
  ' goto writing',
];
/** Reads the EEPROM's byte at `address` into `to`, as Example 3-1 does. */
const eepromRead = (address: number, to: number) => [
  ...inBank(2, `movlw ${hex(address)}`, 'movwf eeadr'),
  ...inBank(3, 'bcf eecon1, eepgd', 'bsf eecon1, rd'),
  ...inBank(2, 'movf eedata, w'),
  ` movwf ${hex(to)}`,
];

// Section 3.0: the data EEPROM. MPLAB X takes 8 ms to write a byte, the longest the datasheet allows, and runs its
// programs at 1 µs an instruction cycle. Each program reads back only bytes it wrote. A write that doesn't start
// leaves WR set for good, so those programs don't wait for it.
const EEPROM = [
  program(
    'an EEPROM write: WR clears and EEIF is set when it ends',
    lines(eepromByte(1, 0x5a), EEPROM_WRITE, eecon1To(0x21), WAIT_FOR_WRITE, eecon1To(0x22), eepromRead(1, 0x23)),
  ),
  interrupts(
    'EEIF interrupts when a write ends',
    [
      inBank(1, 'bsf pie2, eeie'),
      [' bsf intcon, peie', ' bsf intcon, gie'],
      eepromByte(2, 0xa5),
      EEPROM_WRITE,
      ['count:', ' incf 0x20, f', ' goto count'],
    ],
    [' goto finish'],
  ),
  program(
    'EEIF from a write wakes the chip from SLEEP',
    lines(
      inBank(1, 'bsf pie2, eeie'),
      ' bsf intcon, peie',
      eepromByte(3, 0x3c),
      EEPROM_WRITE,
      ' sleep',
      ' nop',
      eecon1To(0x21),
      eepromRead(3, 0x22),
    ),
  ),
  interrupts(
    'EEIF from a write wakes the chip from SLEEP, and the instruction after it runs before the interrupt',
    [
      inBank(1, 'bsf pie2, eeie'),
      [' bsf intcon, peie', ' bsf intcon, gie'],
      eepromByte(3, 0x3d),
      EEPROM_WRITE,
      [' sleep', ' incf 0x21, f', ' incf 0x22, f'],
    ],
    [' goto finish'],
  ),
  program(
    'a write takes EEADR and EEDATA as WR is set',
    lines(
      ...[eepromByte(4, 0x11), EEPROM_WRITE, eepromByte(5, 0x22), WAIT_FOR_WRITE],
      ...[eepromRead(4, 0x21), eepromRead(5, 0x22)],
    ),
  ),
  program(
    'RD set during a write reads nothing, and stays set',
    lines(
      eepromByte(6, 0x33),
      EEPROM_WRITE,
      eepromByte(7, 0x44),
      inBank(3, 'bsf eecon1, rd'),
      eecon1To(0x21),
      WAIT_FOR_WRITE,
      eecon1To(0x22),
    ),
  ),
  program(
    'clearing WR or WREN doesn’t stop a write',
    lines(
      eepromByte(8, 0x55),
      EEPROM_WRITE,
      inBank(3, 'bcf eecon1, wr', 'bcf eecon1, wren'),
      eecon1To(0x21),
      WAIT_FOR_WRITE,
      eepromRead(8, 0x22),
    ),
  ),
  program(
    'a second write while one is under way is ignored',
    lines(
      ...[eepromByte(9, 0x66), EEPROM_WRITE, eepromByte(10, 0x77), EEPROM_WRITE, WAIT_FOR_WRITE],
      ...[eepromRead(9, 0x21), eepromRead(10, 0x22)],
    ),
  ),
  ...(
    [
      ['WR without the unlock sequence', inBank(3, 'bsf eecon1, wren', 'bsf eecon1, wr')],
      ['an instruction between AAh and WR', inBank(3, 'bsf eecon1, wren', ...unlock({ beforeWr: ['nop'] }))],
      ['an instruction between 55h and AAh', inBank(3, 'bsf eecon1, wren', ...unlock({ afterFirst: ['nop'] }))],
      ['55h, another byte and AAh', inBank(3, 'bsf eecon1, wren', ...unlock({ afterFirst: ['clrf eecon2'] }))],
    ] as const
  ).map(([what, write]) =>
    program(`${what} leaves WR set and writes nothing`, lines(eepromByte(11, 0x88), write, eecon1To(0x21))),
  ),
  {
    ...program('WR can’t be set without WREN', lines(eepromByte(12, 0x99), inBank(3, ...unlock()), eecon1To(0x21))),
    mplabDiffers:
      'The datasheet says WR can’t be set unless WREN is (section 3.4). MPLAB X v6.35 sets it, and it stays set.',
  },
  program(
    'the bits of EECON1 the program can write, and EECON2 reading as 0',
    lines(
      inBank(3, 'movlw 0x7c', 'movwf eecon1', 'movf eecon1, w'),
      ' movwf 0x21',
      inBank(3, 'movlw 0x55', 'movwf eecon2', 'movf eecon2, w'),
      ' movwf 0x22',
    ),
  ),
  program('an erased EEPROM byte reads FFh', lines(eepromRead(0xfe, 0x21))),
];

/** A program run with `stimulus` on its analog pins. */
function withVolts(stimulus: Stimulus, program: ComparisonProgram): ComparisonProgram {
  return { ...program, stimulus };
}

/** Starts a log at 0x40, through FSR. */
const LOG_START = [' movlw 0x40', ' movwf fsr'];
/** Logs W. */
const LOG_W = [' movwf indf', ' incf fsr, f'];
/** Logs `register`, read in `bank`. */
const logFrom = (bank: number, register: string) => [...inBank(bank, `movf ${register}, w`), ...LOG_W];
/** Writes `value` to a bank 1 register. */
const set1 = (register: string, value: number) => inBank(1, `movlw ${hex(value)}`, `movwf ${register}`);
/** Turns the comparators off, which programs do before they end, so their pins are digital again. */
const COMPARATORS_OFF = set1('cmcon', 0x07);
/** RA0 at 1 V, RA1 at 3 V, RA2 at 2 V and RA3 at 4 V, so each way a mode wires them gives other outputs. */
const FOUR_INPUTS: Stimulus = [{ at: 0, volts: { RA0: 1, RA1: 3, RA2: 2, RA3: 4 } }];
/** RA0 at 1 V and RA3 at 4 V, then RA0 at 4.5 V after 100 instruction cycles, which turns C1OUT off in mode 010. */
const C1_FALLS: Stimulus = [
  { at: 0, volts: { RA0: 1, RA3: 4 } },
  { at: 100, volts: { RA0: 4.5 } },
];
/** CMCON's modes from 000 to 111, each with CIS clear and set. */
const MODES = range(16).map((index) => (index >> 1) | ((index & 1) << 3));

// Sections 12.0 and 13.0: the comparators and their voltage reference, with voltages on RA0–RA3 from a stimulus
// file. ADCON1 is left making those pins analog, as MPLAB X reads a comparator's analog pins as digital ones.
const COMPARATORS = [
  withVolts(
    FOUR_INPUTS,
    program(
      'each comparator mode wires its inputs as Figure 12-1 shows, with CVREF at 2.5 V',
      lines(
        LOG_START,
        set1('cvrcon', 0xac),
        MODES.map((mode) => [set1('cmcon', mode), ' nop', logFrom(1, 'cmcon')]),
        COMPARATORS_OFF,
      ),
    ),
  ),
  withVolts(
    FOUR_INPUTS,
    program(
      'the outputs are valid in the instruction after a mode change, which sets CMIF',
      lines(
        LOG_START,
        range(4).map((delay) => [
          set1('cmcon', 0x07),
          ' bcf pir2, cmif',
          inBank(1, 'movlw 0x02', 'movwf cmcon', ...range(delay).map(() => 'nop'), 'movf cmcon, w'),
          LOG_W,
          logFrom(0, 'pir2'),
        ]),
        COMPARATORS_OFF,
      ),
    ),
  ),
  withVolts(
    FOUR_INPUTS,
    program(
      'a write or read of CMCON ends the mismatch, and CxINV inverts an output',
      lines(
        LOG_START,
        set1('cmcon', 0x02),
        [' nop', ' nop'],
        logFrom(0, 'pir2'),
        [' bcf pir2, cmif', ' nop'],
        logFrom(0, 'pir2'),
        logFrom(1, 'cmcon'),
        [' bcf pir2, cmif', ' nop'],
        logFrom(0, 'pir2'),
        inBank(1, 'bsf cmcon, c1inv'),
        ' nop',
        logFrom(0, 'pir2'),
        logFrom(1, 'cmcon'),
        COMPARATORS_OFF,
      ),
    ),
  ),
  withVolts(
    [{ at: 0, volts: { RA0: 2, RA1: 2 } }],
    program(
      'CVREF is VR/24 of VDD with CVRR set, VDD/4 and VR/32 of it without, and 0 V with CVREN clear',
      lines(
        LOG_START,
        set1('cmcon', 0x06),
        [0xa0, 0x80].map((cvrcon) => range(16).map((step) => [set1('cvrcon', cvrcon | step), logFrom(1, 'cmcon')])),
        [0x2f, 0x00].map((cvrcon) => [set1('cvrcon', cvrcon), logFrom(1, 'cmcon')]),
        COMPARATORS_OFF,
      ),
    ),
  ),
  withVolts(
    [{ at: 0, volts: { RA0: 1, RA1: 2, RA3: 4 } }],
    program(
      'CVROE puts CVREF on RA2, which C2 compares in mode 010',
      lines(
        LOG_START,
        set1('cmcon', 0x02),
        [0xc0, 0xcf, 0x80, 0x8f, 0x40].map((cvrcon) => [set1('cvrcon', cvrcon), logFrom(1, 'cmcon')]),
        set1('cvrcon', 0x00),
        COMPARATORS_OFF,
      ),
    ),
  ),
  program(
    'equal voltages make an output 1 on the PIC16F877A, as in MPLAB X',
    lines(LOG_START, set1('cmcon', 0x02), ' nop', logFrom(1, 'cmcon'), COMPARATORS_OFF),
  ),
  withVolts(
    FOUR_INPUTS,
    program(
      'C2OUT drives RA5 while TRISA makes it an output, in modes 011 and 101',
      lines(
        LOG_START,
        set1('adcon1', 0x06),
        set1('trisa', 0x1f),
        [0x03, 0x05].map((mode) => [set1('cmcon', mode), ' movf porta, w', ' andlw 0x20', LOG_W]),
        COMPARATORS_OFF,
        set1('trisa', 0x3f),
        set1('adcon1', 0x00),
      ),
    ),
  ),
  {
    ...withVolts(
      FOUR_INPUTS,
      program(
        'with its TRISA bit set, RA5 is an input that C2OUT doesn’t drive',
        lines(
          LOG_START,
          set1('adcon1', 0x06),
          set1('cmcon', 0x05),
          [' movf porta, w', ' andlw 0x20', LOG_W],
          COMPARATORS_OFF,
          set1('adcon1', 0x00),
        ),
      ),
    ),
    mplabDiffers:
      'The datasheet says the TRISA bits still enable RA4’s and RA5’s outputs (section 12.5). MPLAB X v6.35 reads ' +
      'C2OUT on RA5 while it’s an input.',
  },
  {
    ...withVolts(
      FOUR_INPUTS,
      program(
        'the pins a comparator mode makes analog read as 0 from PORTA',
        lines(
          LOG_START,
          set1('adcon1', 0x06),
          [0x00, 0x02, 0x04, 0x07].map((mode) => [
            set1('cmcon', mode),
            [' movf porta, w', ' andlw 0x0f', LOG_W],
          ]),
          set1('adcon1', 0x00),
        ),
      ),
    ),
    mplabDiffers:
      'The datasheet says the pins a comparator mode makes analog read as 0 (Figure 12-1). MPLAB X v6.35 reads ' +
      'them as digital inputs while ADCON1 makes them digital.',
  },
  withVolts(
    C1_FALLS,
    program(
      'an input that changes an output sets CMIF, which wakes the chip from SLEEP',
      lines(
        LOG_START,
        set1('cmcon', 0x02),
        inBank(1, 'bsf pie2, cmie'),
        [' bsf intcon, peie', ' bcf pir2, cmif', ' sleep', ' nop'],
        logFrom(0, 'pir2'),
        logFrom(1, 'cmcon'),
        COMPARATORS_OFF,
      ),
    ),
  ),
  withVolts(
    C1_FALLS,
    interrupts(
      'CMIF interrupts when an input changes an output',
      [
        set1('cmcon', 0x02),
        inBank(1, 'bsf pie2, cmie'),
        [' bcf pir2, cmif', ' bsf intcon, peie', ' bsf intcon, gie'],
        ['count:', ' incf 0x20, f', ' goto count'],
      ],
      [' goto finish'],
    ),
  ),
  {
    ...withVolts(
      C1_FALLS,
      program(
        'a mismatch sets CMIF again after it’s cleared, until CMCON is read',
        lines(
          LOG_START,
          set1('cmcon', 0x02),
          [' bcf pir2, cmif', 'wait:', ' incf 0x20, f', ' btfss pir2, cmif', ' goto wait'],
          range(2).map(() => [' bcf pir2, cmif', ' nop', logFrom(0, 'pir2')]),
          logFrom(1, 'cmcon'),
          [' bcf pir2, cmif', ' nop'],
          logFrom(0, 'pir2'),
          COMPARATORS_OFF,
        ),
      ),
    ),
    mplabDiffers:
      'The datasheet says a mismatch goes on setting CMIF until CMCON is read (section 12.6). MPLAB X v6.35 sets ' +
      'it once for each change of an output.',
  },
  program(
    'CMCON and CVRCON after reset, and the bits the program can write',
    lines(
      LOG_START,
      logFrom(1, 'cmcon'),
      logFrom(1, 'cvrcon'),
      inBank(1, 'movlw 0xff', 'movwf cmcon', 'movwf cvrcon'),
      logFrom(1, 'cmcon'),
      logFrom(1, 'cvrcon'),
      set1('cvrcon', 0x00),
    ),
  ),
];

/** Instruction cycles between the input sweep's steps, which its logging loop takes each time round (3 × 29 + 14). */
const SWEEP_STEP = 101;
/** The input sweep's voltages, 0 V to 5 V in 0.1 V steps, rising or falling. */
const sweepVolts = (rising: boolean) => range(51).map((step) => (rising ? step : 50 - step) / 10);

/**
 * RA0 (a TTL input) and RE0 (a Schmitt trigger input) swept by a stimulus file, with ADCON1 making every pin digital:
 * each step's voltage reaches both pins 50 cycles into it, before the loop logs what they read, as bit 0 (RA0) and
 * bit 1 (RE0) of a byte from 0x40.
 */
function inputSweep(rising: boolean): ComparisonProgram {
  const volts = sweepVolts(rising);
  const stimulus: Stimulus = volts.map((v, step) => ({ at: step ? 50 + SWEEP_STEP * step : 0, volts: { RA0: v, RE0: v } }));
  const source = lines(
    LOG_START,
    set1('adcon1', 0x06),
    ` movlw ${volts.length}`,
    ' movwf 0x30',
    'step:',
    ' movlw 29',
    ' movwf 0x31',
    'wait:',
    ' decfsz 0x31, f',
    ' goto wait',
    ' movf porte, w',
    ' andlw 0x01',
    ' movwf 0x32',
    ' bcf status, c',
    ' rlf 0x32, f',
    ' movf porta, w',
    ' andlw 0x01',
    ' iorwf 0x32, w',
    LOG_W,
    ' decfsz 0x30, f',
    ' goto step',
  );
  const name = `a TTL input (RA0) and a Schmitt trigger input (RE0), ${rising ? 'rising' : 'falling'} through 0–5 V`;
  return {
    ...withVolts(stimulus, program(name, source)),
    mplabDiffers:
      'The datasheet gives a TTL input, such as RA0, a HIGH from 2.0 V and a LOW to 0.8 V, and a Schmitt trigger ' +
      'input, such as RE0, a HIGH from 0.8 VDD and a LOW to 0.2 VDD (section 17.2), and Enki switches there ' +
      '(decision 62). MPLAB X v6.35 reads both pins alike, HIGH from 3.4 V rising and LOW from 1.5 V falling, and ' +
      'takes the falling sweep’s 5 V up only nine steps in.',
  };
}

// Section 4.0's buffers and section 17.1's input levels: TTL on RA0, a Schmitt trigger on RE0 (in I/O mode).
const INPUT_LEVELS = [inputSweep(true), inputSweep(false)];

export const COMPARISON_PROGRAMS: ComparisonProgram[] = [
  ...INSTRUCTIONS,
  ...STATUS_DESTINATION,
  ...BANKS,
  ...INDIRECT,
  ...PROGRAM_FLOW,
  ...INTERRUPTS,
  ...PERIPHERALS,
  ...ANALOG_AND_CCP,
  ...EEPROM,
  ...COMPARATORS,
  ...INPUT_LEVELS,
  ...range(44).map((index) => randomProgram(index + 1)),
];
