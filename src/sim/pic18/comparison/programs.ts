// Programs that run on Enki's PIC18 simulator and on the simulator in MPLAB X, to check that both end the same way
// (PIC18 week 1). `npm run pic-comparison` runs them in MPLAB X and records how each ends in
// firmware/pic18-comparison/mplab.json; comparison.test.ts checks that Enki ends the same way.
//
// Each program is source for ../testAssembler, and ends at the label `done`. Most log what they find through FSR2,
// from 0x100. They stay away from the peripherals, which aren't simulated yet, and from SLEEP that nothing wakes.

export interface ComparisonProgram {
  name: string;
  source: string;
  /** The configuration bytes, where they differ from CONFIG in snapshot.ts. */
  config?: Record<number, number>;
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

export const COMPARISON_PROGRAMS: ComparisonProgram[] = [
  ...INSTRUCTIONS,
  ...PROGRAM_FLOW,
  ...STATUS_DESTINATION,
  ...BANKS,
  ...INDIRECT,
  ...TABLE_READS,
  ...INTERRUPTS,
  ...RESETS,
  ...range(40).map((index) => randomProgram(index + 1)),
];
