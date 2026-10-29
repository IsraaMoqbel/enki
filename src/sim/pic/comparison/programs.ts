// Programs that run on Enki's PIC simulator and on the simulator in MPLAB X, to check that both end the same way
// (roadmap week 10). `npm run pic-comparison` runs them in MPLAB X and records how each ends in
// firmware/pic-comparison/mplab.json; comparison.test.ts checks that Enki ends the same way.
//
// Each program is source for ../testAssembler. It ends at the label `done`, with W saved in the last byte of common
// RAM (0x7F), because W isn't in data memory. Programs stay away from registers with peripherals behind them (ports,
// timers, the serial port), which Enki doesn't simulate until week 11, and from SLEEP, which stops MPLAB X's clock but
// not Enki's yet.

export interface ComparisonProgram {
  name: string;
  source: string;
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

export const COMPARISON_PROGRAMS: ComparisonProgram[] = [
  ...INSTRUCTIONS,
  ...STATUS_DESTINATION,
  ...BANKS,
  ...INDIRECT,
  ...PROGRAM_FLOW,
  ...INTERRUPTS,
  ...range(44).map((index) => randomProgram(index + 1)),
];
