// Programs that run on Enki's PIC18 simulator and on the simulator in MPLAB X, to check that both end the same way
// (PIC18 week 1). `npm run pic-comparison` runs them in MPLAB X and records how each ends in
// firmware/pic18-comparison/mplab.json; comparison.test.ts checks that Enki ends the same way.
//
// Each program is source for ../testAssembler, and ends at the label `done`. Most log what they find through FSR2,
// from 0x100. They stay away from SLEEP that nothing wakes, and from the EUSART and MSSP, whose timing MPLAB X doesn't
// simulate; pins are read with nothing connected, which MPLAB X reads as 0.

import type { Stimulus } from '../../pic/comparison/stimulus';

export interface ComparisonProgram {
  name: string;
  source: string;
  /** The configuration bytes, where they differ from CONFIG in snapshot.ts. */
  config?: Record<number, number>;
  /** Voltages on the analog pins, for the comparators. */
  stimulus?: Stimulus;
  /** Why MPLAB X ends this program differently from Enki, when the datasheet says Enki is right. */
  mplabDiffers?: string;
}

/** Where every program ends. */
const END = `
done:
 bra $`;

/** The log starts at 0x100. */
const LOG = ' lfsr 2, 0x100';

function program(name: string, main: Lines, after: Lines = '', config?: Record<number, number>): ComparisonProgram {
  return { name, source: lines(LOG, main, END, after), ...(config && { config }) };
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

/** Writes each register to the log, changing no flags. */
function log(...registers: string[]): string[] {
  return registers.map((register) => ` movff ${register}, postinc2`);
}

/** Logs a literal, changing W. */
function logValue(value: number): string[] {
  return [` movlw ${hex(value)}`, ' movwf postinc2'];
}

/** Sets STATUS to `flags`, changing W. */
function setFlags(flags: number): string[] {
  return [` movlw ${hex(flags)}`, ' movwf status'];
}

/** Flags before each case, in turn: none, all, C alone, and all but C. */
const FLAG_PATTERNS = [0x00, 0x1f, 0x01, 0x1e];

/** In the access bank: the register instructions work on, and one that says whether the next instruction ran. */
const SCRATCH = '0x5f';
const MARK = '0x5e';

// W and register values whose results between them set and clear every flag: zero, carries out of bits 7 and 3,
// borrows, and changes of sign.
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
  [0x7f, 0x80],
  [0xff, 0x01],
];

/**
 * An instruction on SCRATCH with each pair of OPERANDS, with each of `flagPatterns` before it in turn. Each case logs
 * W, the register, the STATUS bits in `statusBits`, whether the next instruction ran, and `extra`.
 */
function registerCases(
  name: string,
  instructions: string[],
  { extra = [] as string[], flagPatterns = FLAG_PATTERNS, statusBits = 0x1f } = {},
): ComparisonProgram {
  // With FLAG_PATTERNS, each case has the next pattern; with others, each pair of operands has every pattern.
  const cases = instructions.flatMap((instruction) =>
    OPERANDS.flatMap(([w, f], index) =>
      (flagPatterns === FLAG_PATTERNS ? [FLAG_PATTERNS[index % 4]] : flagPatterns).map((flags) => ({ instruction, w, f, flags })),
    ),
  );
  return program(name, [
    cases.map(({ instruction, w, f, flags }) => [
      ` clrf ${MARK}`,
      ` movlw ${hex(f)}`,
      ` movwf ${SCRATCH}`,
      setFlags(flags),
      ` movlw ${hex(w)}`,
      ` ${instruction}`,
      ` setf ${MARK}`,
      log('wreg', SCRATCH),
      statusBits === 0x1f ? log('status') : [` movf status, w`, ` andlw ${hex(statusBits)}`, ' movwf postinc2'],
      log(MARK, ...extra),
    ]),
    // STATUS itself is compared at the end too, so a program that leaves bits out of the log clears it.
    statusBits === 0x1f ? [] : setFlags(0),
  ]);
}

/** C, Z and N: STATUS without DC and OV. */
const WITHOUT_DC_AND_OV = 0x15;

/**
 * ADDWFC, SUBWFB and SUBFWB with a carry (or borrow) in: whatever C says the instruction adds 1 (or takes 1 away).
 */
const CARRY_IN: Record<string, number[]> = { addwfc: [0x01, 0x1f], subwfb: [0x00, 0x1e], subfwb: [0x00, 0x1e] };

/** A literal instruction with each pair of OPERANDS; each case logs W, STATUS and `extra`. */
function literalCases(mnemonic: string, extra: string[] = []): ComparisonProgram {
  return program(
    mnemonic,
    OPERANDS.map(([w, k], index) => [
      setFlags(FLAG_PATTERNS[index % 4]),
      ` movlw ${hex(w)}`,
      ` ${mnemonic} ${hex(k)}`,
      log('wreg', 'status', ...extra),
    ]),
  );
}

const WITH_DESTINATION = [
  'addwf',
  'addwfc',
  'andwf',
  'comf',
  'decf',
  'decfsz',
  'dcfsnz',
  'incf',
  'incfsz',
  'infsnz',
  'iorwf',
  'movf',
  'rlcf',
  'rlncf',
  'rrcf',
  'rrncf',
  'subfwb',
  'subwf',
  'subwfb',
  'swapf',
  'xorwf',
];
const WITHOUT_DESTINATION = ['cpfseq', 'cpfsgt', 'cpfslt', 'tstfsz', 'setf', 'clrf', 'negf', 'movwf'];
const LITERAL = ['addlw', 'andlw', 'iorlw', 'movlw', 'sublw', 'xorlw'];

const INSTRUCTIONS = [
  // MPLAB X works out DC, and OV after a borrow, differently from the datasheet for the instructions that take C in:
  // their programs leave those two bits out, and the next ones check them.
  ...WITH_DESTINATION.map((mnemonic) =>
    registerCases(mnemonic, [`${mnemonic} ${SCRATCH}, w`, `${mnemonic} ${SCRATCH}, f`], {
      statusBits: CARRY_IN[mnemonic] ? WITHOUT_DC_AND_OV : 0x1f,
    }),
  ),
  ...Object.entries(CARRY_IN).map(([mnemonic, flagPatterns]) => ({
    ...registerCases(`${mnemonic}: DC and OV with a carry or borrow in`, [`${mnemonic} ${SCRATCH}, w`], { flagPatterns }),
    mplabDiffers:
      'MPLAB X v6.35 adds the carry (or borrow) to W before the register, and works out DC, and OV after a borrow, ' +
      'from that second sum only. The datasheet (Register 5-2) defines DC as a carry out of bit 3 of the result and ' +
      'OV as an overflow of the signed result, which Enki works out from the whole sum, as an adder with a carry in does.',
  })),
  ...WITHOUT_DESTINATION.map((mnemonic) => registerCases(mnemonic, [`${mnemonic} ${SCRATCH}`])),
  registerCases('mulwf', [`mulwf ${SCRATCH}`], { extra: ['prodh', 'prodl'] }),
  ...LITERAL.map((mnemonic) => literalCases(mnemonic)),
  literalCases('mullw', ['prodh', 'prodl']),
  program(
    'daw after adding packed BCD numbers',
    [
      [0x00, 0x00],
      [0x09, 0x01],
      [0x15, 0x27],
      [0x45, 0x55],
      [0x99, 0x01],
      [0x99, 0x99],
      [0x50, 0x50],
      [0x38, 0x29],
      [0x80, 0x90],
      [0x08, 0x09],
      [0x19, 0x19],
      [0x91, 0x18],
    ].map(([a, b]) => [` movlw ${hex(a)}`, ` addlw ${hex(b)}`, ' daw', log('wreg', 'status')]),
  ),
  program(
    'daw on any W with DC and C',
    [0x00, 0x09, 0x0a, 0x0f, 0x90, 0x99, 0x9a, 0xa0, 0xa9, 0xfa, 0xff, 0x5f].flatMap((w) =>
      [0x00, 0x02, 0x01, 0x03, 0x1c].map((flags) => [setFlags(flags), ` movlw ${hex(w)}`, ' daw', log('wreg', 'status')]),
    ),
  ),
  program(
    'bsf, bcf and btg',
    range(8).map((bit) => [
      ` bsf ${hex(0x20 + bit)}, ${bit}`,
      ' setf 0x30',
      ` bcf 0x30, ${bit}`,
      log('0x30'),
      ` movlw ${hex(0x5a)}`,
      ' movwf 0x31',
      ` btg 0x31, ${bit}`,
      log('0x31'),
    ]),
  ),
  program(
    'btfsc and btfss',
    [' movlw 0x5a', ` movwf ${SCRATCH}`],
    range(8).map((bit) => [
      ` btfsc ${SCRATCH}, ${bit}`,
      ` bsf ${hex(0x20 + bit)}, 0`,
      ` btfss ${SCRATCH}, ${bit}`,
      ` bsf ${hex(0x28 + bit)}, 0`,
    ]),
  ),
  program(
    'skips over two-word instructions',
    [
      ' setf 0x20',
      ' btfsc 0x20, 0\n movff 0x20, 0x21',
      ' btfss 0x20, 0\n movff 0x20, 0x22',
      ' tstfsz 0x23\n lfsr 0, 0x123',
      ' movlw 0xff\n cpfseq 0x20\n goto done',
      ' incfsz 0x20, f\n call done',
      ' decfsz 0x20, w\n nop',
      log('0x21', '0x22', 'fsr0l', 'fsr0h'),
    ],
  ),
];

/** For each conditional branch, with its flag set and clear: logs 1 if it branched, 0 if not. */
const BRANCHES = program(
  'conditional branches',
  (
    [
      ['bz', 0x04],
      ['bnz', 0x04],
      ['bc', 0x01],
      ['bnc', 0x01],
      ['bov', 0x08],
      ['bnov', 0x08],
      ['bn', 0x10],
      ['bnn', 0x10],
    ] as const
  ).flatMap(([mnemonic, flag]) =>
    [flag, 0x1f & ~flag].map((flags, index) => [
      setFlags(flags),
      ` ${mnemonic} taken_${mnemonic}_${index}`,
      ' movlw 0',
      ` bra next_${mnemonic}_${index}`,
      `taken_${mnemonic}_${index}:`,
      ' movlw 1',
      `next_${mnemonic}_${index}:`,
      ' movwf postinc2',
    ]),
  ),
);

/** Calls nested `depth` deep through RCALL, each level logging the stack pointer and then its return. */
function nestedCalls(name: string, depth: number, config?: Record<number, number>): ComparisonProgram {
  return program(
    name,
    [
      // After a stack reset, the program starts again: it logs STKPTR and stops.
      ' btfsc stkptr, stkful',
      ' bra again',
      ' btfsc stkptr, stkunf',
      ' bra again',
      ` movlw ${depth}`,
      ' movwf 0x20',
      ' rcall level',
      log('stkptr'),
      ' bra done',
      'again:',
      ' lfsr 2, 0x180',
      log('stkptr', 'rcon'),
      ' bra done',
      'level:',
      log('stkptr', 'tosl'),
      ' decfsz 0x20, f',
      ' rcall level',
      logValue(0xee),
      ' return',
    ],
    '',
    config,
  );
}

const STVREN_OFF = { 6: 0x80 };

const PCL_CYCLES =
  'MPLAB X v6.35 counts 1 cycle for an instruction that writes PCL. The datasheet says an instruction that changes ' +
  'the PC takes 2 (Table 26-2, note 2), and Enki counts 2; the jumps and results are the same.';

/** Two tables of RETLWs, in pages 0x23 and 0x24. */
const TABLES = [
  ' org 0x2300',
  'table:',
  ' addwf pcl, f',
  range(4).map((index) => ` retlw ${hex(0x11 * (index + 1))}`),
  ' org 0x2400',
  'other:',
  ' nop',
  range(4).map((index) => ` retlw ${hex(0x80 + index)}`),
];

const PROGRAM_FLOW = [
  BRANCHES,
  program(
    'bra and rcall over long distances',
    [' rcall far', ' bra over', ' org 0x7f0', 'far:', logValue(1), ' return', 'over:', ' bra back', 'there:', logValue(2)],
    [' org 0xf00', 'back:', logValue(3), ' bra there'],
  ),
  program(
    'goto and call anywhere in program memory',
    [' call far1', ' call far2, fast', ' goto far3', 'from3:'],
    [
      ' org 0x4000\nfar1:',
      logValue(1),
      ' return',
      ' org 0x7ffa\nfar2:',
      ' return fast',
      ' org 0x5554\nfar3:',
      logValue(3),
      ' goto from3',
    ],
  ),
  nestedCalls('30 nested calls', 30),
  nestedCalls('31 nested calls set STKFUL, and with STVREN reset the chip', 31),
  {
    ...nestedCalls('33 nested calls without STVREN lose the pushes after the 31st', 33, STVREN_OFF),
    mplabDiffers:
      'MPLAB X v6.35 sets STKFUL on the 31st push but leaves the stack pointer at 30, so it holds 30 return ' +
      'addresses. The datasheet (section 5.1.3.4) says the stack pointer goes to 31 and keeps the 31st push.',
  },
  program(
    'return with nothing on the stack, without STVREN, goes to 0 and sets STKUNF',
    [' btfsc stkptr, stkunf', ' bra again', ' return', 'again:', log('stkptr', 'tosl', 'tosh', 'tosu')],
    '',
    STVREN_OFF,
  ),
  program(
    'pop with nothing on the stack, with STVREN, resets the chip',
    [' btfsc stkptr, stkunf', ' bra again', ' bsf rcon, ipen', ' movlw 5', ' movwf bsr', ' pop', 'again:', log('stkptr', 'rcon', 'bsr')],
  ),
  program(
    'push, pop and the top of the stack',
    [
      ' push',
      ' push',
      log('stkptr', 'tosl', 'tosh', 'tosu'),
      ' pop',
      log('stkptr', 'tosl'),
      ' movlw low(target)',
      ' movwf tosl',
      ' movlw high(target)',
      ' movwf tosh',
      ' return',
      logValue(0x99),
      'target:',
      log('stkptr', 'tosl'),
      ' movlw 0x1f',
      ' movwf tosu',
      ' movlw 0x34',
      ' movwf tosl',
      log('tosu', 'tosl', 'stkptr'),
    ],
  ),
  program(
    'stkptr: the pointer can be written, STKFUL and STKUNF only cleared',
    [
      // The stack's contents are unknown at power-on, so the program reads only what it wrote.
      ' movlw 3',
      ' movwf stkptr',
      log('stkptr'),
      ' movlw 0x55',
      ' movwf tosl',
      log('tosl'),
      ' setf stkptr',
      log('stkptr'),
      ' clrf stkptr',
      log('stkptr', 'tosl'),
    ],
  ),
  program(
    'call fast and return fast',
    [
      ' movlw 0x5a',
      ' movlb 3',
      setFlags(0x15),
      ' movlw 0x5a',
      ' call sub, fast',
      log('wreg', 'status', 'bsr'),
      ' call sub2',
      log('wreg', 'status', 'bsr'),
      ' bra done',
      'sub:',
      ' clrf wreg',
      ' movlb 9',
      ' return fast',
      'sub2:',
      ' movlw 0x33',
      ' movlb 2',
      ' return fast',
    ],
  ),
  {
    ...program(
      'a computed goto through a table of RETLWs',
      [
        range(4).map((index) => [' movlw high(table)', ' movwf pclath', ` movlw ${index * 2}`, ' call table', ' movwf postinc2']),
        ' bra done',
      ],
      TABLES,
    ),
    mplabDiffers: PCL_CYCLES,
  },
  {
    ...program(
      'a computed goto: ADDWF PCL reads PCL, which loads PCLATH',
      [range(2).map((index) => [' movlw high(other)', ' movwf pclath', ` movlw ${index * 2}`, ' call table', ' movwf postinc2']), log('pclath'), ' bra done'],
      TABLES,
    ),
    mplabDiffers:
      'In MPLAB X v6.35, the read of PCL in ADDWF PCL leaves PCLATH as it was, so the jump goes to the page PCLATH ' +
      'had. The datasheet says any read of PCL loads PCLATH and PCLATU (section 5.1.1), and its computed goto ' +
      '(Example 5-2) relies on it.',
  },
  program('reading PCL loads PCLATH and PCLATU', [' clrf pclath', ' goto there', ' org 0x1238', 'there:', ' movf pcl, w', log('wreg', 'pclath', 'pclatu')]),
  // Written with an odd value, PCL keeps bit 0 clear (section 5.1.1); MPLAB X v6.35 jumps to the odd address, and its
  // program runs off the rails, so only pic18Cpu.test.ts checks that.
  {
    ...program(
      'a write to PCL jumps within PCLATU:PCLATH',
      [' movlw high(there)', ' movwf pclath', ' movlw low(there)', ' movwf pcl', logValue(0x99), 'there:', logValue(1)],
    ),
    mplabDiffers: PCL_CYCLES,
  },
  program('erased program memory runs as NOP', [' goto 0x100', ' org 0x200']),
];

/** STATUS as each instruction's destination, after setting its flags each way. Logs W and STATUS. */
function statusCases(name: string, cases: string[][]): ComparisonProgram {
  return program(
    name,
    cases.flatMap((instructions) =>
      [0x00, 0x1f, 0x0a].map((flags) => [setFlags(flags), instructions.map((instruction) => ` ${instruction}`), log('wreg', 'status')]),
    ),
  );
}

const STATUS_DESTINATION = [
  statusCases('STATUS as a destination: moves, bits and clears', [
    ['clrf status'],
    ['setf status'],
    ['movlw 0xff', 'movwf status'],
    ['movlw 0x00', 'movwf status'],
    ['swapf status, f'],
    ['bcf status, c'],
    ['bsf status, n'],
    ['btg status, z'],
    ['movff 0x5f, status'],
  ]),
  statusCases('STATUS as a destination: arithmetic and logic', [
    ['movlw 0x01', 'addwf status, f'],
    ['movlw 0xfc', 'addwf status, f'],
    ['movlw 0x01', 'subwf status, f'],
    ['incf status, f'],
    ['decf status, f'],
    ['negf status'],
    ['comf status, f'],
    ['rrcf status, f'],
    ['rlncf status, f'],
    ['movlw 0x0f', 'andwf status, f'],
    ['movlw 0xe0', 'iorwf status, f'],
    ['movlw 0xff', 'xorwf status, f'],
    ['movf status, f'],
    ['decfsz status, f'],
    ['incfsz status, f'],
  ]),
];

const BANKS = [
  program(
    'the access bank and BSR',
    [
      ' movlb 3',
      ' movlw 0x11',
      ' movwf 0x20, a',
      ' movlw 0x22',
      ' movwf 0x20, b',
      ' movlw 0x33',
      ' movwf 0x5f, a',
      ' movlw 0x44',
      ' movwf 0x60, b',
      ' movlw 0x07',
      ' movwf 0xe0, a', // BSR
      ' movlw 0x55',
      ' movwf 0xff, b',
      ' movf 0xe8, w, a', // WREG
      ' movwf 0x5e',
      log('bsr'),
    ],
  ),
  program(
    'every bank with RAM, and the unimplemented ones',
    range(16).map((bank) => [
      ` movlb ${bank}`,
      ` movlw ${hex(bank + 1)}`,
      ' movwf 0x40, b',
      ' movf 0x40, w, b',
      ' movwf postinc2',
    ]),
  ),
  program(
    'unimplemented special registers and bits',
    [
      ['0xf60', '0xf61', '0xf85', '0xf8e', '0xf97', '0xf9c', '0xfa3', '0xfaa', '0xfb9', '0xfd4'].map((register) => [
        ` setf ${register}`,
        ` movf ${register}, w`,
        ' movwf postinc2',
      ]),
      // FSR2H is left alone: FSR2 keeps the log.
      ['bsr', 'fsr0h', 'fsr1h', 'pclatu', 'tblptru', 'wdtcon', 'intcon3', 'intcon2', 'status'].map((register) => [
        ` setf ${register}`,
        log(register),
      ]),
    ],
  ),
  {
    ...program(
      'rcon: TO and PD can only be read',
      [log('rcon'), ' clrf rcon', log('rcon'), ' setf rcon', log('rcon'), ' movlw 0x5c', ' movwf rcon', log('rcon')],
    ),
    mplabDiffers: 'MPLAB X v6.35 lets the program clear TO and PD, which the datasheet marks read-only (Register 4-1).',
  },
];

/** Each way of reaching memory through FSRn, from 0x200, logging the FSR after each through `logFsr`. */
function fsrCases(fsr: number, logFsr = 2): Lines[] {
  const at = (address: number) => ` lfsr ${fsr}, ${hex(address)}`;
  const save = [`fsr${fsr}h`, `fsr${fsr}l`].map((register) => ` movff ${register}, postinc${logFsr}`);
  return [
    [at(0x200), ' movlw 0x11', ` movwf indf${fsr}`, save],
    [at(0x210), ' movlw 0x22', ` movwf postinc${fsr}`, ` movwf postinc${fsr}`, save],
    [at(0x220), ' movlw 0x33', ` movwf postdec${fsr}`, ` movwf postdec${fsr}`, save],
    [at(0x230), ' movlw 0x44', ` movwf preinc${fsr}`, ` movwf preinc${fsr}`, save],
    [at(0x240), ' movlw 0x05', ` movwf plusw${fsr}`, ' movlw 0xfb', ` movwf plusw${fsr}`, ' movlw 0x80', ` movwf plusw${fsr}`, save],
    [at(0x250), ` incf postinc${fsr}, f`, ` incf postinc${fsr}, w`, ` movf postdec${fsr}, w`, save],
    [at(0x2ff), ` movff postinc${fsr}, postinc${fsr}`, save],
  ];
}

const INDIRECT = [
  ...[0, 1].map((fsr) => program(`indirect addressing through FSR${fsr}`, fsrCases(fsr))),
  program('indirect addressing through FSR2', [' lfsr 0, 0x100', fsrCases(2, 0)]),
  program(
    'block copies with movff through two FSRs',
    [
      ' lfsr 0, 0x300',
      range(8).map((index) => [` movlw ${hex(0x10 + index)}`, ' movwf postinc0']),
      ' lfsr 0, 0x300',
      ' lfsr 1, 0x410',
      ' movlw 8',
      ' movwf 0x20',
      'copy:',
      ' movff postinc0, postdec1',
      ' decfsz 0x20, f',
      ' bra copy',
      log('fsr0l', 'fsr1l'),
    ],
  ),
  program(
    'an FSR wraps around at 0xFFF',
    [' lfsr 0, 0xfff', ' movf postinc0, w', log('fsr0h', 'fsr0l'), ' movlw 0x66', ' movwf postdec0', log('fsr0h', 'fsr0l', '0x000')],
  ),
  program(
    'an INDF register reached through an FSR reads 0 and ignores writes',
    [
      ' lfsr 0, 0xfe7',
      ' movlw 0x55',
      ' movwf indf0',
      ' movf indf0, w',
      log('wreg', 'status'),
      ' lfsr 1, 0xfee',
      ' movlw 0x66',
      ' movwf indf1',
      log('fsr0h', 'fsr0l'),
    ],
  ),
  program(
    'an FSR pointing at itself',
    [' lfsr 0, 0xfe9', ' movlw 0x40', ' movwf postinc0', log('fsr0h', 'fsr0l'), ' lfsr 1, 0xfe1', ' incf preinc1, f', log('fsr1h', 'fsr1l')],
  ),
  program(
    'movff with special registers',
    [
      ' movlw 0x12',
      ' movff wreg, 0x7a0',
      ' movff 0x7a0, prodl',
      ' movlw 0x34',
      ' movwf 0x21',
      ' movff 0x21, wreg',
      ' movff status, 0x22',
      log('prodl', 'wreg', '0x22'),
    ],
  ),
];

const TABLE_READS = [
  program(
    'table reads in each mode',
    [
      ' movlw upper(data)\n movwf tblptru',
      ' movlw high(data)\n movwf tblptrh',
      ' movlw low(data)\n movwf tblptrl',
      ' tblrd*+',
      log('tablat', 'tblptrl'),
      ' tblrd*+',
      log('tablat', 'tblptrl'),
      ' tblrd*',
      log('tablat', 'tblptrl'),
      ' tblrd*-',
      log('tablat', 'tblptrl'),
      ' tblrd+*',
      log('tablat', 'tblptrl'),
      ' tblrd+*',
      log('tablat', 'tblptrl'),
      ' setf tblptrl\n tblrd*+',
      log('tablat', 'tblptrl', 'tblptrh', 'tblptru'),
      ' clrf tblptrh\n clrf tblptrl\n tblrd*-',
      log('tablat', 'tblptrl', 'tblptrh', 'tblptru'),
      ' bra done',
      'data:',
      ' db 0x11, 0x22, 0x33, 0x44, 0x55, 0x66',
    ],
  ),
  program(
    'table reads of the configuration bytes and ID locations',
    [
      ' movlw 0x30\n movwf tblptru\n clrf tblptrh\n clrf tblptrl',
      range(14).map(() => [' tblrd*+', log('tablat')]),
      ' movlw 0x20\n movwf tblptru\n clrf tblptrl',
      range(8).map(() => [' tblrd*+', log('tablat')]),
    ],
  ),
  {
    ...program('table reads of the device ID, and past the end of program memory', [
      ' movlw 0x3f\n movwf tblptru\n setf tblptrh\n movlw 0xfe\n movwf tblptrl',
      range(2).map(() => [' tblrd*+', log('tablat')]),
      ' movlw 0x01\n movwf tblptru\n clrf tblptrl\n tblrd*',
      log('tablat'),
    ]),
    mplabDiffers:
      'MPLAB X v6.35 reads 0xFF from both. The datasheet gives the PIC18F4550’s device ID as 0x12 in DEVID2 ' +
      '(Table 25-1), and says reads past the end of program memory give 0 (section 5.1).',
  },
  program(
    'table writes only move TBLPTR',
    [' movlw 0x5a\n movwf tablat', ' tblwt*+', ' tblwt*+', ' tblwt*-', ' tblwt+*', log('tablat', 'tblptrl'), ' clrf tblptrl', ' tblrd*', log('tablat')],
  ),
];

/**
 * A program with a high-priority routine at 0x08 and a low-priority one at 0x18 (each jumping to its code), and main
 * starting the log.
 */
function interrupts(name: string, main: Lines, high: Lines, low: Lines = ' retfie'): ComparisonProgram {
  return {
    name,
    source: lines(' org 0', ' bra main', ' org 8', ' bra high', ' org 0x18', ' bra low', 'main:', LOG, main, END, 'high:', high, 'low:', low),
  };
}

/** Logs the routine and STATUS, clears `flag`, and returns. */
const routine = (value: number, flag: string, fast = '') => [logValue(value), ` bcf ${flag}`, log('intcon'), ` retfie${fast}`];

const PRIORITIES = [' bsf rcon, ipen', ' bcf intcon2, tmr0ip'];

const INTERRUPTS = [
  ...(
    [
      ['tmr0', 'intcon, tmr0ie', 'intcon, tmr0if'],
      ['int0', 'intcon, int0ie', 'intcon, int0if'],
      ['rb', 'intcon, rbie', 'intcon, rbif'],
      ['int1', 'intcon3, int1ie', 'intcon3, int1if'],
      ['int2', 'intcon3, int2ie', 'intcon3, int2if'],
    ] as const
  ).map(([source, enable, flag]) =>
    interrupts(
      `${source}: a flag the program sets calls 0x08 at once`,
      [` bsf ${enable}`, ' bsf intcon, gie', ` bsf ${flag}`, logValue(0x55), log('intcon')],
      routine(0x11, flag),
    ),
  ),
  interrupts(
    'retfie fast restores W, STATUS and BSR',
    [' movlb 3', ' bsf intcon, tmr0ie', ' bsf intcon, gie', ' movlw 0x5a', ' bsf status, n', ' bsf intcon, tmr0if', log('wreg', 'status', 'bsr')],
    [' clrf status', ' movlb 7', ' movlw 0x11', ' bcf intcon, tmr0if', ' retfie fast'],
  ),
  interrupts(
    'a flag set before GIE is answered right after the instruction that sets GIE',
    [' bsf intcon, rbie', ' bsf intcon, rbif', logValue(1), ' bsf intcon, gie', logValue(2)],
    routine(0x11, 'intcon, rbif'),
  ),
  interrupts(
    'a peripheral interrupt also needs PEIE',
    [' bsf pie1, tmr1ie', ' bsf pir1, tmr1if', ' bsf intcon, gie', logValue(1), ' bsf intcon, peie', logValue(2)],
    routine(0x11, 'pir1, tmr1if'),
  ),
  interrupts(
    'movff and movwf can set a flag',
    [' movlw 0xa4', ' movff wreg, intcon', logValue(1), ' movlw 0x89', ' movwf intcon', logValue(2)],
    [logValue(0x11), ' clrf intcon', ' retfie'],
  ),
  interrupts(
    'with priorities, a low-priority interrupt calls 0x18, and a high-priority one interrupts its routine',
    [PRIORITIES, ' movlw 0xe8', ' movwf intcon', ' bsf intcon, tmr0if', logValue(1)],
    routine(0x11, 'intcon, rbif', ' fast'),
    [logValue(0x22), ' bsf intcon, rbif', logValue(0x23), ' bcf intcon, tmr0if', log('intcon'), ' retfie'],
  ),
  interrupts(
    'with priorities, a low-priority interrupt waits for the high-priority routine',
    [PRIORITIES, ' movlw 0xe8', ' movwf intcon', ' bsf intcon, rbif', logValue(1)],
    [logValue(0x11), ' bsf intcon, tmr0if', ' bcf intcon, rbif', log('intcon'), ' retfie'],
    routine(0x22, 'intcon, tmr0if'),
  ),
  interrupts(
    'with priorities, GIEH alone allows high-priority peripheral interrupts; low ones need GIEL',
    [
      ' bsf rcon, ipen',
      ' bcf ipr1, tmr2ip',
      ' bsf pie1, tmr2ie',
      ' bsf pir1, tmr2if',
      ' bsf intcon, gieh',
      logValue(1),
      ' bsf pie1, tmr1ie',
      ' bsf pir1, tmr1if',
      logValue(2),
      ' bsf intcon, giel',
      logValue(3),
    ],
    routine(0x11, 'pir1, tmr1if'),
    routine(0x22, 'pir1, tmr2if'),
  ),
  interrupts(
    'with priorities, clearing GIEH stops low-priority interrupts too',
    [PRIORITIES, ' bsf intcon, tmr0ie', ' bsf intcon, giel', ' bsf intcon, tmr0if', logValue(1), ' bsf intcon, gieh', logValue(2)],
    [' retfie'],
    routine(0x22, 'intcon, tmr0if'),
  ),
  interrupts(
    'with priorities, INT0 is always high priority',
    [' bsf rcon, ipen', ' bcf intcon2, tmr0ip', ' bcf intcon2, rbip', ' bsf intcon, int0ie', ' bsf intcon, gieh', ' bsf intcon, int0if', logValue(1)],
    routine(0x11, 'intcon, int0if'),
    routine(0x22, 'intcon, int0if'),
  ),
  interrupts(
    'with priorities, INT1 and INT2 follow their priority bits',
    [
      ' bsf rcon, ipen',
      ' bcf intcon3, int1ip',
      ' movlw 0xc0',
      ' movwf intcon',
      ' bsf intcon3, int1ie',
      ' bsf intcon3, int2ie',
      ' bsf intcon3, int1if',
      logValue(1),
      ' bsf intcon3, int2if',
      logValue(2),
      // MPLAB X sets RBIF along the way, which comes with PORTB: the comparison leaves it out.
      ' bcf intcon, rbif',
    ],
    [logValue(0x11), ' bcf intcon3, int2if', log('intcon3'), ' retfie'],
    [logValue(0x22), ' bcf intcon3, int1if', log('intcon3'), ' retfie'],
  ),
  interrupts(
    'a high-priority interrupt in a low-priority routine overwrites the fast register stack',
    [PRIORITIES, ' movlw 0xe8', ' movwf intcon', ' movlb 1', ' movlw 0x77', ' bsf intcon, tmr0if', log('wreg', 'bsr')],
    [' movlb 2', ' movlw 0x11', ' bcf intcon, rbif', ' retfie fast'],
    [' movlb 3', ' movlw 0x22', ' bsf intcon, rbif', ' movwf postinc2', ' bcf intcon, tmr0if', ' retfie fast'],
  ),
  interrupts(
    'retfie without priorities sets GIE even if the routine set it',
    [' bsf intcon, int0ie', ' bsf intcon, gie', ' bsf intcon, int0if', log('intcon')],
    [' bcf intcon, int0if', ' bsf intcon, gie', ' bcf intcon, peie', log('intcon'), ' retfie'],
  ),
  interrupts(
    'a flag left set calls the routine again right after RETFIE',
    [' bsf intcon, tmr0ie', ' bsf intcon, gie', ' bsf intcon, tmr0if', log('0x20')],
    [' incf 0x20, f', ' movlw 3', ' cpfslt 0x20', ' bcf intcon, tmr0if', ' retfie'],
  ),
];

/** Runs `start`, then logs `register` after 0 to `delays` − 1 cycles more: what it holds, cycle by cycle. */
function cycleByCycle(start: Lines, register: string, delays: number): Lines {
  return range(delays).map((delay) => [start, range(delay).map(() => ' nop'), log(register)]);
}

/** Counts in 0x20 until `register`'s `bit` is set, then logs the registers in `then`. */
function waitForFlag(register: string, bit: string, then: string[]): Lines {
  return ['wait:', ' incf 0x20, f', ` btfss ${register}, ${bit}`, ' bra wait', log(...then)];
}

/**
 * A timer's interrupts: after `setup`, main counts in 0x20 while the routine logs `logged` on each of `times`
 * interrupts, runs `routine` and clears `flag` ("pir1.tmr1if").
 */
function timerInterrupts(
  name: string,
  setup: Lines,
  flag: string,
  logged: string[],
  { times = 3, routine = [] as string[] } = {},
): ComparisonProgram {
  const [register, bit] = flag.split('.');
  return interrupts(
    name,
    [setup, 'count:', ' incf 0x20, f', ` movlw ${hex(logged.length * times)}`, ' cpfseq fsr2l', ' bra count'],
    [log(...logged), routine, ` bcf ${register}, ${bit}`, ' retfie'],
  );
}

const RESTART_TIMER1 = [' clrf tmr1h', ' clrf tmr1l'];
// CCPR1 = 6 in compare mode: RC2 an output, Timer1 on at 1:1.
const COMPARE_SETUP = [' bcf trisc, 2', ' movlw 6', ' movwf ccpr1l', ' clrf ccpr1h', ' movlw 0x01', ' movwf t1con'];
// CCPR1 = 5 in special event mode, with Timer1 on at 1:2^prescale.
const specialEvent = (prescale: number) => [
  ' movlw 5\n movwf ccpr1l\n clrf ccpr1h\n movlw 0x0b\n movwf ccp1con',
  ` movlw ${hex(0x01 | (prescale << 4))}\n movwf t1con`,
];
// ADCON1 = 0000 1110: AN0 the only analog pin.
const AN0_ONLY = ' movlw 0x0e\n movwf adcon1';

// Sections 10.0 to 14.0 of the datasheet: the ports and the timers, with nothing connected to the pins.
const PERIPHERALS = [
  program(
    'TMR0L holds still for two cycles after a write, then counts instruction cycles',
    [' movlw 0xc8\n movwf t0con', cycleByCycle(' clrf tmr0l', 'tmr0l', 6)],
  ),
  ...[0, 1, 2].map((ps) =>
    program(`TMR0L with a 1:${2 << ps} prescaler, which a write clears`, [
      ` movlw ${hex(0xc0 | ps)}\n movwf t0con`,
      // The NOPs leave the prescaler part-way, for the write to clear.
      cycleByCycle(' nop\n nop\n nop\n clrf tmr0l', 'tmr0l', 4 + (4 << ps)),
    ]),
  ),
  program('in 16-bit mode TMR0H buffers the high byte, read and written with TMR0L', [
    ' movlw 0x88\n movwf t0con\n movlw 0x12\n movwf tmr0h\n movlw 0xf9\n movwf tmr0l',
    range(6).map(() => log('tmr0l', 'tmr0h')),
  ]),
  program('TMR0IF is set when TMR0L overflows', [
    ' movlw 0xc8\n movwf t0con\n movlw 0xf0\n movwf tmr0l\n bcf intcon, tmr0if',
    waitForFlag('intcon', 'tmr0if', ['tmr0l']),
  ]),
  timerInterrupts(
    'Timer0 interrupts with a 1:4 prescaler',
    ' movlw 0xc1\n movwf t0con\n movlw 0xe0\n movwf tmr0l\n movlw 0xa0\n movwf intcon',
    'intcon.tmr0if',
    ['tmr0l', '0x20'],
  ),
  program('TMR1 counts instruction cycles from a write', [' movlw 0x01\n movwf t1con', cycleByCycle(' clrf tmr1l', 'tmr1l', 5)]),
  program('TMR1 with a 1:8 prescaler, which a write to TMR1H clears', [
    ' movlw 0x31\n movwf t1con',
    cycleByCycle(' nop\n nop\n nop\n clrf tmr1h\n clrf tmr1l', 'tmr1l', 20),
  ]),
  program('with RD16, TMR1H is a buffer read and written with TMR1L', [
    ' movlw 0x81\n movwf t1con\n movlw 0x12\n movwf tmr1h\n movlw 0xfa\n movwf tmr1l',
    range(6).map(() => log('tmr1h', 'tmr1l', 'tmr1h')),
  ]),
  program('TMR1IF is set when TMR1 overflows from FFFFh', [
    ' setf tmr1h\n movlw 0xe8\n movwf tmr1l\n movlw 0x01\n movwf t1con',
    waitForFlag('pir1', 'tmr1if', ['tmr1l', 'tmr1h']),
  ]),
  timerInterrupts(
    'Timer1 interrupts with a 1:2 prescaler, reloaded by the routine',
    ' bsf pie1, tmr1ie\n setf tmr1h\n movlw 0xd0\n movwf tmr1l\n movlw 0x11\n movwf t1con\n movlw 0xc0\n movwf intcon',
    'pir1.tmr1if',
    ['tmr1l', 'tmr1h', '0x20'],
    { routine: [' setf tmr1h'] },
  ),
  program('TMR3 counts instruction cycles from a write', [' movlw 0x01\n movwf t3con', cycleByCycle(' clrf tmr3l', 'tmr3l', 5)]),
  program('TMR3IF is set when TMR3 overflows', [
    ' setf tmr3h\n movlw 0xf0\n movwf tmr3l\n movlw 0x11\n movwf t3con',
    waitForFlag('pir2', 'tmr3if', ['tmr3l', 'tmr3h']),
  ]),
  program('TMR2 counts up to PR2, then starts again from 0', [
    ' movlw 3\n movwf pr2\n movlw 0x04\n movwf t2con',
    cycleByCycle(' clrf tmr2', 'tmr2', 10),
    log('pir1'),
  ]),
  program('TMR2IF comes from the postscaler', [
    // Postscaler 1:3, Timer2 on, prescaler 1:4.
    ' movlw 9\n movwf pr2\n movlw 0x15\n movwf t2con\n bcf pir1, tmr2if',
    waitForFlag('pir1', 'tmr2if', ['tmr2']),
  ]),
  timerInterrupts(
    'Timer2 interrupts with a 1:16 prescaler and 1:2 postscaler',
    ' movlw 2\n movwf pr2\n bsf pie1, tmr2ie\n movlw 0x0e\n movwf t2con\n movlw 0xc0\n movwf intcon',
    'pir1.tmr2if',
    ['tmr2', '0x20'],
  ),
  program('outputs read back what they drive, from PORTx and from LATx', [
    ' movlw 0x0f\n movwf adcon1',
    ['trisa', 'trisb', 'trisc', 'trisd', 'trise'].map((tris) => ` clrf ${tris}`),
    ' movlw 0x3f\n movwf lata\n movlw 0x5a\n movwf latb\n movlw 0xc5\n movwf latc\n movlw 0x3c\n movwf latd\n movlw 0x07\n movwf late',
    log('porta', 'portb', 'portc', 'portd', 'porte', 'lata', 'latb', 'latc', 'latd', 'late'),
  ]),
  // RA6 is OSC2 with the crystal, though MPLAB X drives it as a port pin, so it's left low.
  program('ADCON1 picks which of PORTA, PORTB and PORTE read as analog', [
    ' clrf trisa\n clrf trisb\n clrf trise\n movlw 0x3f\n movwf lata\n setf latb\n setf late',
    range(16).map((pcfg) => [` movlw ${hex(pcfg)}`, ' movwf adcon1', log('porta', 'portb', 'porte')]),
  ]),
  program('TRIS registers keep only their own bits', [
    ['trisa', 'trisb', 'trisc', 'trisd', 'trise'].map((tris) => ` setf ${tris}`),
    log('trisa', 'trisc', 'trise'),
    ['trisa', 'trisb', 'trisc', 'trisd', 'trise'].map((tris) => ` clrf ${tris}`),
    log('trisa', 'trisc', 'trise'),
  ]),
  program('PORTB’s pull-ups hold its inputs high', [' bcf intcon2, 7\n movlw 0x0f\n movwf trisb\n clrf latb', log('portb')]),
  {
    ...program('PORTE’s RDPU turns on PORTD’s pull-ups', [' bsf porte, 7', log('portd', 'porte')]),
    mplabDiffers: 'MPLAB X v6.35 doesn’t simulate PORTD’s pull-ups, which RDPU turns on (section 10.4).',
  },
  // RBIF is unknown at power-on (Table 4-4), and MPLAB X sets it, so the program reads PORTB and clears it first.
  program('RB0 to RB2 as outputs set INT0IF to INT2IF on the edges INTCON2 picks', [
    ' movlw 0xf8\n movwf trisb\n movf portb, w\n bcf intcon, rbif\n bcf intcon, int0if\n clrf intcon3',
    ' bsf latb, 0\n bsf latb, 1\n bsf latb, 2',
    log('intcon', 'intcon3'),
    ' bcf intcon, int0if\n clrf intcon3\n bcf intcon2, 6\n bcf intcon2, 5',
    ' bcf latb, 0\n bcf latb, 1\n bcf latb, 2',
    log('intcon', 'intcon3'),
  ]),
  program('RB4–RB7 set RBIF when they become inputs that differ from the last read of PORTB', [
    ' movlw 0x0f\n movwf trisb\n movlw 0xf0\n movwf latb\n movf portb, w\n bcf intcon, rbif',
    log('intcon'),
    ' setf trisb',
    log('intcon'),
    ' movf portb, w\n bcf intcon, rbif',
    log('intcon'),
  ]),
];

// Sections 15.0 to 21.0: the A/D converter and the CCP modules.
const ANALOG_AND_CCP = [
  program('GO clears after a conversion of 11 TAD, with TAD = 2 TOSC', [
    AN0_ONLY,
    ' movlw 0x80\n movwf adcon2\n movlw 0x01\n movwf adcon0',
    cycleByCycle(' bsf adcon0, 1', 'adcon0', 10),
  ]),
  program('ADIF is set when a conversion ends', [
    AN0_ONLY,
    ' movlw 0x80\n movwf adcon2\n movlw 0x01\n movwf adcon0',
    cycleByCycle(' bcf pir1, adif\n bsf adcon0, 1', 'pir1', 10),
  ]),
  program(
    'conversion times for each A/D clock and acquisition time',
    // ADCS for TOSC × 2, 8, 32, 4, 16 and 64, then ACQT for 2, 4, 6, 8, 12, 16 and 20 TAD with TOSC × 2.
    [
      AN0_ONLY,
      ' movlw 0x01\n movwf adcon0',
      [...[0, 1, 2, 4, 5, 6].map((adcs) => 0x80 | adcs), ...range(7).map((acqt) => 0x80 | ((acqt + 1) << 3))].map(
        (adcon2, index) => [
          ` movlw ${hex(adcon2)}`,
          ' movwf adcon2',
          ' bsf adcon0, 1',
          `wait${index}:`,
          ` incf ${hex(0x20 + index)}, f`,
          ' btfsc adcon0, 1',
          ` bra wait${index}`,
        ],
      ),
    ],
  ),
  timerInterrupts(
    'A/D interrupts, with a new conversion started by the routine',
    [AN0_ONLY, ' bsf pie1, adie\n movlw 0x81\n movwf adcon2\n movlw 0x01\n movwf adcon0\n movlw 0xc0\n movwf intcon\n bsf adcon0, 1'],
    'pir1.adif',
    ['0x20'],
    { routine: [' bsf adcon0, 1'] },
  ),
  // PWM with PR2 = 7 and no prescaler: an 8-cycle period, 3 of them high (duty 12). PORTC is read every other cycle,
  // starting on an even cycle and then on an odd one.
  ...[0, 1].map((offset) =>
    program(`PWM on RC2, read from PORTC from cycle ${offset}`, [
      ' bcf trisc, 2\n movlw 7\n movwf pr2\n movlw 3\n movwf ccpr1l\n movlw 0x0c\n movwf ccp1con\n movlw 0x04\n movwf t2con',
      range(offset).map(() => ' nop'),
      range(16).map(() => log('portc')),
    ]),
  ),
  program('a new PWM duty cycle starts with the next period', [
    ' bcf trisc, 2\n movlw 7\n movwf pr2\n movlw 1\n movwf ccpr1l\n movlw 0x0c\n movwf ccp1con\n movlw 0x04\n movwf t2con',
    ' movlw 6\n movwf ccpr1l',
    range(12).map(() => log('ccpr1h')),
  ]),
  program('compare mode sets RC2 when TMR1 reaches CCPR1', [
    COMPARE_SETUP,
    cycleByCycle([' clrf ccp1con\n movlw 0x08\n movwf ccp1con', RESTART_TIMER1], 'portc', 10),
  ]),
  program('compare mode sets CCP1IF when TMR1 reaches CCPR1', [
    COMPARE_SETUP,
    cycleByCycle([' clrf ccp1con\n movlw 0x08\n movwf ccp1con\n bcf pir1, ccp1if', RESTART_TIMER1], 'pir1', 10),
  ]),
  {
    ...program('compare mode 0010 toggles RC2 at each match', [
      COMPARE_SETUP,
      ' movlw 0x02\n movwf ccp1con',
      cycleByCycle(RESTART_TIMER1, 'portc', 10),
      log('pir1'),
    ]),
    mplabDiffers:
      'In MPLAB X v6.35 the pin goes back a cycle after it toggles, so each match makes a pulse. The datasheet has ' +
      'the output toggle on each match (Register 15-1), as Enki does.',
  },
  ...[0, 1].map((prescale) =>
    program(`a special event trigger resets TMR1 after CCPR1, with a 1:${1 << prescale} prescaler`, [
      specialEvent(prescale),
      cycleByCycle(RESTART_TIMER1, 'tmr1l', 12),
    ]),
  ),
  program('a special event trigger sets CCP1IF', [specialEvent(0), cycleByCycle([RESTART_TIMER1, ' bcf pir1, ccp1if'], 'pir1', 10)]),
  program('with T3CCP2, CCP1’s special event trigger resets TMR3', [
    ' movlw 5\n movwf ccpr1l\n clrf ccpr1h\n movlw 0x0b\n movwf ccp1con\n movlw 0x41\n movwf t3con',
    cycleByCycle(' clrf tmr3h\n clrf tmr3l', 'tmr3l', 12),
  ]),
  program('CCP2’s special event trigger every 6 cycles keeps the A/D converting for 14 cycles in each 18', [
    AN0_ONLY,
    ' movlw 0x80\n movwf adcon2\n movlw 0x01\n movwf adcon0',
    ' movlw 5\n movwf ccpr2l\n clrf ccpr2h\n movlw 0x0b\n movwf ccp2con\n clrf tmr1h\n clrf tmr1l\n movlw 0x01\n movwf t1con',
    range(16).map(() => log('tmr1l', 'adcon0')),
  ]),
  ...(['adcon0', 'pir1'] as const).map((register) =>
    program(`CCP2’s special event trigger starts a conversion (${register === 'adcon0' ? 'GO' : 'ADIF'})`, [
      AN0_ONLY,
      ' movlw 0x80\n movwf adcon2\n movlw 0x01\n movwf adcon0',
      ' movlw 5\n movwf ccpr2l\n clrf ccpr2h\n movlw 0x0b\n movwf ccp2con\n movlw 0x01\n movwf t1con',
      cycleByCycle([...(register === 'pir1' ? [' bcf pir1, adif'] : []), ...RESTART_TIMER1], register, 12),
    ]),
  ),
];

const RESETS = [
  program(
    'the RESET instruction',
    [
      ' btfss rcon, ri',
      ' bra again',
      ' movlb 5',
      ' lfsr 0, 0x123',
      ' lfsr 2, 0x180',
      ' movlw 0x5f',
      ' movwf intcon',
      ' clrf intcon2',
      ' clrf intcon3',
      ' bsf rcon, ipen',
      ' clrf ipr1',
      ' setf pie1',
      ' movlw 0x12',
      ' movwf tblptrl',
      ' movwf tablat',
      ' movwf pclath',
      ' push',
      ' movlw 0x99',
      ' reset',
      'again:',
      ' lfsr 2, 0x100',
      log('wreg', 'rcon', 'bsr', 'fsr0h', 'fsr0l', 'intcon', 'intcon2', 'intcon3', 'ipr1', 'pie1', 'tblptrl', 'tablat'),
      log('pclath', 'stkptr'),
    ],
  ),
  program(
    'SLEEP with an enabled interrupt flag already set runs as a NOP',
    [' bsf intcon, int0ie', ' bsf intcon, int0if', ' sleep', log('rcon'), ' bsf rcon, ipen', ' sleep', log('rcon')],
  ),
  program('CLRWDT sets TO and PD', [' clrwdt', log('rcon')]),
];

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

const BIT = ['bcf', 'bsf', 'btfsc', 'btfss', 'btg'];
const SKIPPING = ['cpfseq', 'cpfsgt', 'cpfslt', 'tstfsz'];
const WITHOUT_DESTINATION_RANDOM = ['clrf', 'setf', 'negf', 'movwf', 'mulwf', ...SKIPPING];
/** Without the instructions that take C in, whose DC and OV MPLAB X works out its own way. */
const WITH_DESTINATION_RANDOM = WITH_DESTINATION.filter((mnemonic) => !CARRY_IN[mnemonic]);

/**
 * 50 random instructions on 8 registers in the access bank, 8 in bank 3 reached through BSR, and through FSR0 (which
 * points into bank 3), without jumps. Skips skip whatever comes next, two-word instructions included, and the program
 * ends with a NOP so the last one has something to skip.
 */
function randomProgram(seed: number): ComparisonProgram {
  const random = seeded(seed);
  const below = (count: number) => Math.floor(random() * count);
  const pick = <T>(items: T[]) => items[below(items.length)];
  const byte = () => hex(below(0x100));
  const register = () => {
    const kind = random();
    if (kind < 0.15) return pick(['indf0', 'postinc0', 'postdec0', 'preinc0', 'plusw0']);
    if (kind < 0.55) return hex(0x20 + below(8));
    if (kind < 0.6) return 'wreg';
    return `${hex(0x320 + below(8))}`;
  };
  const instruction = (): string[] => {
    const kind = random();
    if (kind < 0.45) return [` ${pick(WITH_DESTINATION_RANDOM)} ${register()}, ${pick(['w', 'f'])}`];
    if (kind < 0.6) return [` ${pick(BIT)} ${register()}, ${below(8)}`];
    if (kind < 0.72) return [` ${pick(WITHOUT_DESTINATION_RANDOM)} ${register()}`];
    if (kind < 0.85) return [` ${pick([...LITERAL, 'mullw'])} ${byte()}`];
    if (kind < 0.92) return [` movff ${register()}, ${register()}`];
    if (kind < 0.96) return [' daw'];
    return [` lfsr 0, ${hex(0x320 + below(8))}`];
  };
  return program(`random ${seed}`, [
    ' movlb 3',
    range(8).map((index) => [` movlw ${byte()}`, ` movwf ${hex(0x20 + index)}`, ` movlw ${byte()}`, ` movwf ${hex(0x320 + index)}`]),
    ` lfsr 0, ${hex(0x320 + below(8))}`,
    setFlags(below(0x20)),
    ` movlw ${byte()}`,
    range(50).map(instruction),
    ' nop',
    log('wreg', 'status', 'fsr0l', 'prodh', 'prodl'),
  ]);
}

/** Sets EEADR and EEDATA, the address and byte for a write. */
const eepromByte = (address: number, value: number) => [
  ` movlw ${hex(address)}`,
  ' movwf eeadr',
  ` movlw ${hex(value)}`,
  ' movwf eedata',
];
/** Writes 55h and AAh to EECON2, with `between` after each, and sets WR: Example 7-2 without its GIE. */
const unlock = (between: { afterFirst?: string[]; beforeWr?: string[] } = {}) => [
  ' movlw 0x55',
  ' movwf eecon2',
  ...(between.afterFirst ?? []),
  ' movlw 0xaa',
  ' movwf eecon2',
  ...(between.beforeWr ?? []),
  ' bsf eecon1, wr',
];
/** Points EECON1 at the data EEPROM, rather than program memory or the configuration bytes. */
const DATA_EEPROM = [' bcf eecon1, eepgd', ' bcf eecon1, cfgs'];
/** Starts writing EEDATA to EEADR. */
const EEPROM_WRITE = [...DATA_EEPROM, ' bsf eecon1, wren', ...unlock()];
/** Logs the EEPROM's byte at `address`, read as Example 7-1 does. */
const eepromRead = (address: number) => [` movlw ${hex(address)}`, ' movwf eeadr', ...DATA_EEPROM, ' bsf eecon1, rd'];
const WAIT_FOR_WRITE = ['writing:', ' btfsc eecon1, wr', ' bra writing'];
const STOPS_THE_CPU =
  'MPLAB X v6.35 stops the CPU for the 4 ms a write takes, so WR is clear by the next instruction, though the ' +
  'datasheet’s Example 7-2 runs code while the EEPROM writes (section 7.4).';

// Section 7.0: the data EEPROM. A write takes 4 ms. Each program reads back only bytes it wrote. A write that doesn't
// start leaves WR set for good, so those programs don't wait for it.
const EEPROM = [
  {
    ...program('an EEPROM write: WR clears and EEIF is set when it ends', [
      eepromByte(1, 0x5a),
      EEPROM_WRITE,
      log('eecon1'),
      WAIT_FOR_WRITE,
      log('eecon1', 'pir2'),
      eepromRead(1),
      log('eedata'),
    ]),
    mplabDiffers: STOPS_THE_CPU,
  },
  {
    ...program('EEIF interrupts when a write ends', [
      [' bra main', ' org 8', ' bra done'],
      ['main:', ' bsf pie2, eeie', ' bsf intcon, peie', ' bsf intcon, gie'],
      [eepromByte(2, 0xa5), EEPROM_WRITE, 'count:', ' incf 0x20, f', ' bra count'],
    ]),
    mplabDiffers: STOPS_THE_CPU,
  },
  ...(
    [
      ['WR without the unlock sequence', [' bsf eecon1, wren', ' bsf eecon1, wr']],
      ['an instruction between AAh and WR', [' bsf eecon1, wren', ...unlock({ beforeWr: [' nop'] })]],
      ['an instruction between 55h and AAh', [' bsf eecon1, wren', ...unlock({ afterFirst: [' nop'] })]],
    ] as [string, string[]][]
  ).map(([what, write]) =>
    program(`${what} leaves WR set and writes nothing, and RD still reads`, [
      eepromByte(3, 0x88),
      DATA_EEPROM,
      write,
      log('eecon1'),
      eepromRead(3),
      log('eecon1', 'eedata'),
    ]),
  ),
  {
    ...program('WR can’t be set without WREN', [eepromByte(4, 0x99), DATA_EEPROM, unlock(), log('eecon1')]),
    mplabDiffers:
      'The datasheet says WR can’t be set unless WREN is (section 7.4). MPLAB X v6.35 sets it, and it stays set.',
  },
  program('the bits of EECON1 the program can write, and EECON2 reading as 0', [
    ' setf eecon1',
    log('eecon1'),
    ' clrf eecon1',
    log('eecon1'),
    ' movlw 0x55',
    ' movwf eecon2',
    log('eecon2'),
  ]),
  program('an erased EEPROM byte reads FFh', [eepromRead(0xfe), log('eedata')]),
];

/** RA0 at 1 V, RA1 at 3 V, RA2 at 2 V and RA3 at 4 V, so each way a mode wires them gives other outputs. */
const FOUR_INPUTS: Stimulus = [{ at: 0, volts: { RA0: 1, RA1: 3, RA2: 2, RA3: 4 } }];
/** CMCON's modes from 000 to 111, each with CIS clear and set. */
const MODES = range(16).map((index) => (index >> 1) | ((index & 1) << 3));
/** Writes `value` to `register`. */
const set = (register: string, value: number) => [` movlw ${hex(value)}`, ` movwf ${register}`];
const COMPARATORS_OFF = set('cmcon', 0x07);

// Sections 22.0 and 23.0: the comparators and their voltage reference, with voltages on RA0–RA3 from a stimulus file.
// ADCON1 is left making those pins analog, as MPLAB X reads a comparator's analog pins as digital ones.
const COMPARATORS = [
  {
    ...program('each comparator mode wires its inputs as Figure 22-1 shows, with CVREF at 2.5 V', [
      set('cvrcon', 0xac),
      MODES.map((mode) => [set('cmcon', mode), ' nop', log('cmcon')]),
      COMPARATORS_OFF,
    ]),
    stimulus: FOUR_INPUTS,
  },
  {
    ...program('with CVRSS, CVREF comes from VREF+ less VREF-, by the datasheet’s equations', [
      set('cmcon', 0x06),
      [0xb0, 0x90].map((cvrcon) => range(16).map((step) => [set('cvrcon', cvrcon | step), ' nop', log('cmcon')])),
      set('cvrcon', 0x00),
      COMPARATORS_OFF,
    ]),
    stimulus: [{ at: 0, volts: { RA0: 2, RA1: 2, RA2: 1, RA3: 4 } }],
  },
  {
    ...program('CVROE puts CVREF on RA2, which C2 compares in mode 010', [
      set('cmcon', 0x02),
      [0xc0, 0xcf, 0x80, 0x8f, 0x40].map((cvrcon) => [set('cvrcon', cvrcon), ' nop', log('cmcon')]),
      set('cvrcon', 0x00),
      COMPARATORS_OFF,
    ]),
    stimulus: [{ at: 0, volts: { RA0: 1, RA1: 2, RA3: 4 } }],
  },
  {
    ...program('a mode change and CxINV set CMIF, and a write of CMCON ends the mismatch', [
      set('cmcon', 0x02),
      ' nop',
      log('pir2'),
      [' bcf pir2, cmif', ' nop'],
      log('pir2'),
      [' bsf cmcon, 4', ' nop'],
      log('pir2', 'cmcon'),
      COMPARATORS_OFF,
    ]),
    stimulus: FOUR_INPUTS,
  },
  {
    ...program('CMIF interrupts when an input changes an output', [
      [' bra main', ' org 8', ' bra done'],
      ['main:', ...set('cmcon', 0x02), ' bsf pie2, cmie', ' bcf pir2, cmif', ' bsf intcon, peie', ' bsf intcon, gie'],
      ['count:', ' incf 0x20, f', ' bra count'],
    ]),
    stimulus: [
      { at: 0, volts: { RA0: 1, RA3: 4 } },
      { at: 100, volts: { RA0: 4.5 } },
    ],
  },
  program('CMCON and CVRCON after reset, and the bits the program can write', [
    log('cmcon', 'cvrcon'),
    [' setf cmcon', ' setf cvrcon'],
    log('cmcon', 'cvrcon'),
    ' clrf cvrcon',
  ]),
];

export const COMPARISON_PROGRAMS: ComparisonProgram[] = [
  ...INSTRUCTIONS,
  ...PROGRAM_FLOW,
  ...STATUS_DESTINATION,
  ...BANKS,
  ...INDIRECT,
  ...TABLE_READS,
  ...INTERRUPTS,
  ...RESETS,
  ...PERIPHERALS,
  ...ANALOG_AND_CCP,
  ...EEPROM,
  ...COMPARATORS,
  ...range(40).map((index) => randomProgram(index + 1)),
];
