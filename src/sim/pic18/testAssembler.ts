import { PIC18F4550_REGISTERS } from '../pic/registers';
import { PIC18F4550 } from './chips';
import { ERASED } from './pic18Hex';

// A small PIC18 assembler for the tests, so they need no Microchip tools. One instruction per line, with optional
// `label:` before it and `; comments` after. `org address` moves on to another byte address, `dw` writes words and
// `db` bytes (padded to a whole word). Operands are numbers (12, 0x0c, 0b1100), labels, `$` (this instruction's
// address), the register and bit names below, w or f as a destination, a (access) or b (banked), fast, high(x),
// low(x) and upper(x), and sums such as `table + 2`.
//
// As in MPASM, a register operand is a 12-bit address: one in the access bank (0x000–0x05F, 0xF60–0xFFF) is reached
// through it unless `b` says otherwise; any other goes through BSR.

type Operands = 'fda' | 'fa' | 'fba' | 'k8' | 'k4' | 'n8' | 'n11' | 'call' | 'goto' | 'lfsr' | 'movff' | 's' | 'none';

// Encodings from Table 26-2 of the PIC18F4550 datasheet (DS39632E).
const INSTRUCTIONS: Record<string, [number, Operands]> = {
  addwf: [0x2400, 'fda'],
  addwfc: [0x2000, 'fda'],
  andwf: [0x1400, 'fda'],
  clrf: [0x6a00, 'fa'],
  comf: [0x1c00, 'fda'],
  cpfseq: [0x6200, 'fa'],
  cpfsgt: [0x6400, 'fa'],
  cpfslt: [0x6000, 'fa'],
  decf: [0x0400, 'fda'],
  decfsz: [0x2c00, 'fda'],
  dcfsnz: [0x4c00, 'fda'],
  incf: [0x2800, 'fda'],
  incfsz: [0x3c00, 'fda'],
  infsnz: [0x4800, 'fda'],
  iorwf: [0x1000, 'fda'],
  movf: [0x5000, 'fda'],
  movff: [0xc000, 'movff'],
  movwf: [0x6e00, 'fa'],
  mulwf: [0x0200, 'fa'],
  negf: [0x6c00, 'fa'],
  rlcf: [0x3400, 'fda'],
  rlncf: [0x4400, 'fda'],
  rrcf: [0x3000, 'fda'],
  rrncf: [0x4000, 'fda'],
  setf: [0x6800, 'fa'],
  subfwb: [0x5400, 'fda'],
  subwf: [0x5c00, 'fda'],
  subwfb: [0x5800, 'fda'],
  swapf: [0x3800, 'fda'],
  tstfsz: [0x6600, 'fa'],
  xorwf: [0x1800, 'fda'],
  bcf: [0x9000, 'fba'],
  bsf: [0x8000, 'fba'],
  btfsc: [0xb000, 'fba'],
  btfss: [0xa000, 'fba'],
  btg: [0x7000, 'fba'],
  bc: [0xe200, 'n8'],
  bn: [0xe600, 'n8'],
  bnc: [0xe300, 'n8'],
  bnn: [0xe700, 'n8'],
  bnov: [0xe500, 'n8'],
  bnz: [0xe100, 'n8'],
  bov: [0xe400, 'n8'],
  bra: [0xd000, 'n11'],
  bz: [0xe000, 'n8'],
  call: [0xec00, 'call'],
  clrwdt: [0x0004, 'none'],
  daw: [0x0007, 'none'],
  goto: [0xef00, 'goto'],
  nop: [0x0000, 'none'],
  pop: [0x0006, 'none'],
  push: [0x0005, 'none'],
  rcall: [0xd800, 'n11'],
  reset: [0x00ff, 'none'],
  retfie: [0x0010, 's'],
  retlw: [0x0c00, 'k8'],
  return: [0x0012, 's'],
  sleep: [0x0003, 'none'],
  addlw: [0x0f00, 'k8'],
  andlw: [0x0b00, 'k8'],
  iorlw: [0x0900, 'k8'],
  lfsr: [0xee00, 'lfsr'],
  movlb: [0x0100, 'k4'],
  movlw: [0x0e00, 'k8'],
  mullw: [0x0d00, 'k8'],
  sublw: [0x0800, 'k8'],
  xorlw: [0x0a00, 'k8'],
  'tblrd*': [0x0008, 'none'],
  'tblrd*+': [0x0009, 'none'],
  'tblrd*-': [0x000a, 'none'],
  'tblrd+*': [0x000b, 'none'],
  'tblwt*': [0x000c, 'none'],
  'tblwt*+': [0x000d, 'none'],
  'tblwt*-': [0x000e, 'none'],
  'tblwt+*': [0x000f, 'none'],
};

const TWO_WORDS = new Set<Operands>(['call', 'goto', 'lfsr', 'movff']);

// Register addresses from Table 5-1, every register in the chip's table among them, and bit numbers from Registers 4-1
// (RCON), 5-1 (STKPTR), 5-2 (STATUS), 7-1 (EECON1), 9-1 to 9-3 (INTCON, INTCON2, INTCON3) and 9-4 to 9-9 (PIR, PIE,
// IPR).
const NAMES: Record<string, number> = {
  ...Object.fromEntries(PIC18F4550_REGISTERS.map(([name, address]) => [name.toLowerCase(), address])),
  w: 0,
  f: 1,
  a: 0,
  b: 1,
  fast: 1,
  tosu: 0xfff,
  tosh: 0xffe,
  tosl: 0xffd,
  stkptr: 0xffc,
  pclatu: 0xffb,
  pclath: 0xffa,
  pcl: 0xff9,
  tblptru: 0xff8,
  tblptrh: 0xff7,
  tblptrl: 0xff6,
  tablat: 0xff5,
  prodh: 0xff4,
  prodl: 0xff3,
  intcon: 0xff2,
  intcon2: 0xff1,
  intcon3: 0xff0,
  indf0: 0xfef,
  postinc0: 0xfee,
  postdec0: 0xfed,
  preinc0: 0xfec,
  plusw0: 0xfeb,
  fsr0h: 0xfea,
  fsr0l: 0xfe9,
  wreg: 0xfe8,
  indf1: 0xfe7,
  postinc1: 0xfe6,
  postdec1: 0xfe5,
  preinc1: 0xfe4,
  plusw1: 0xfe3,
  fsr1h: 0xfe2,
  fsr1l: 0xfe1,
  bsr: 0xfe0,
  indf2: 0xfdf,
  postinc2: 0xfde,
  postdec2: 0xfdd,
  preinc2: 0xfdc,
  plusw2: 0xfdb,
  fsr2h: 0xfda,
  fsr2l: 0xfd9,
  status: 0xfd8,
  osccon: 0xfd3,
  wdtcon: 0xfd1,
  rcon: 0xfd0,
  ipr2: 0xfa2,
  pir2: 0xfa1,
  pie2: 0xfa0,
  ipr1: 0xf9f,
  pir1: 0xf9e,
  pie1: 0xf9d,
  c: 0,
  dc: 1,
  z: 2,
  ov: 3,
  n: 4,
  rbif: 0,
  int0if: 1,
  tmr0if: 2,
  rbie: 3,
  int0ie: 4,
  tmr0ie: 5,
  peie: 6,
  giel: 6,
  gie: 7,
  gieh: 7,
  rbip: 0,
  tmr0ip: 2,
  int1if: 0,
  int2if: 1,
  int1ie: 3,
  int2ie: 4,
  int1ip: 6,
  int2ip: 7,
  ipen: 7,
  ri: 4,
  to: 3,
  pd: 2,
  stkful: 7,
  stkunf: 6,
  idlen: 7,
  tmr1if: 0,
  tmr1ie: 0,
  tmr1ip: 0,
  ccp1if: 2,
  sspif: 3,
  txif: 4,
  rcif: 5,
  tmr3if: 1,
  tmr2if: 1,
  tmr2ie: 1,
  tmr2ip: 1,
  adif: 6,
  adie: 6,
  adip: 6,
  ccp2if: 0,
  ccp2ie: 0,
  ccp2ip: 0,
  eeif: 4,
  eeie: 4,
  cmif: 6,
  cmie: 6,
  rd: 0,
  wr: 1,
  wren: 2,
  wrerr: 3,
  cfgs: 6,
  eepgd: 7,
};

interface Line {
  number: number;
  address: number;
  mnemonic: string;
  operands: string[];
}

export interface Assembled {
  /** All of program memory, ERASED where nothing was assembled. */
  bytes: Uint8Array;
  /** Label addresses, by label in lower case. */
  labels: Record<string, number>;
}

export function assemble(source: string, programBytes = PIC18F4550.programBytes): Assembled {
  const labels: Record<string, number> = {};
  const lines: Line[] = [];
  let address = 0;
  for (const [index, raw] of source.split('\n').entries()) {
    let text = raw.replace(/;.*/, '').trim().toLowerCase();
    const label = /^([a-z_]\w*):/.exec(text);
    if (label) {
      labels[label[1]] = address;
      text = text.slice(label[0].length).trim();
    }
    if (!text) continue;
    const [mnemonic, rest = ''] = text.split(/\s+(.*)/);
    const operands = rest ? rest.split(',').map((operand) => operand.trim()) : [];
    if (mnemonic === 'org') {
      address = evaluate(operands[0], {}, address);
      if (address % 2) throw new Error(`Line ${index + 1}: org ${operands[0]} is not a word address`);
      continue;
    }
    lines.push({ number: index + 1, address, mnemonic, operands });
    if (mnemonic === 'db') address += operands.length + (operands.length % 2);
    else if (mnemonic === 'dw') address += operands.length * 2;
    else address += TWO_WORDS.has(INSTRUCTIONS[mnemonic]?.[1]) ? 4 : 2;
  }

  const bytes = new Uint8Array(programBytes).fill(ERASED);
  for (const line of lines) {
    try {
      encode(line, labels).forEach((byte, offset) => (bytes[line.address + offset] = byte));
    } catch (error) {
      throw new Error(`Line ${line.number}: ${(error as Error).message}`);
    }
  }
  return { bytes, labels };
}

/** The bytes a line assembles to: each word low byte first. */
function encode(line: Line, labels: Record<string, number>): number[] {
  const { mnemonic, operands, address } = line;
  const value = (index: number, min: number, max: number) => {
    const result = evaluate(operands[index], labels, address);
    if (result < min || result > max) throw new Error(`${operands[index]} is out of range for ${mnemonic}`);
    return result;
  };
  if (mnemonic === 'db') {
    return operands.map((_, index) => value(index, 0, 0xff)).concat(operands.length % 2 ? [0] : []);
  }
  if (mnemonic === 'dw') return words(...operands.map((_, index) => value(index, 0, 0xffff)));

  const instruction = INSTRUCTIONS[mnemonic];
  if (!instruction) throw new Error(`unknown instruction ${mnemonic}`);
  const [base, kind] = instruction;
  const expected = {
    fda: [1, 3],
    fa: [1, 2],
    fba: [2, 3],
    k8: [1, 1],
    k4: [1, 1],
    n8: [1, 1],
    n11: [1, 1],
    call: [1, 2],
    goto: [1, 1],
    lfsr: [2, 2],
    movff: [2, 2],
    s: [0, 1],
    none: [0, 0],
  }[kind];
  if (operands.length < expected[0] || operands.length > expected[1]) throw new Error(`wrong operands for ${mnemonic}`);
  // The register field and access bit for a 12-bit register operand, with `a` (or `b`) at `bankIndex` if given.
  const register = (bankIndex: number) => {
    const file = value(0, 0, 0xfff);
    const inAccessBank = file < PIC18F4550.accessSplit || file >= 0xf00 + PIC18F4550.accessSplit;
    const banked = operands.length > bankIndex ? value(bankIndex, 0, 1) : inAccessBank ? 0 : 1;
    return (banked << 8) | (file & 0xff);
  };
  // A branch's offset in words from the next instruction, as a `bits`-bit two's complement number.
  const offset = (bits: number) => {
    const words = (value(0, 0, 0x1fffff) - (address + 2)) / 2;
    if (!Number.isInteger(words) || words < -(1 << (bits - 1)) || words >= 1 << (bits - 1)) {
      throw new Error(`${operands[0]} is out of reach of ${mnemonic}`);
    }
    return words & ((1 << bits) - 1);
  };
  const target = () => {
    const byte = value(0, 0, 0x1ffffe);
    if (byte % 2) throw new Error(`${operands[0]} is not a word address`);
    return byte >> 1;
  };
  switch (kind) {
    case 'fda':
      return words(base | ((operands.length > 1 ? value(1, 0, 1) : 1) << 9) | register(2));
    case 'fa':
      return words(base | register(1));
    case 'fba':
      return words(base | (value(1, 0, 7) << 9) | register(2));
    case 'k8':
      return words(base | value(0, 0, 0xff));
    case 'k4':
      return words(base | value(0, 0, 0x0f));
    case 'n8':
      return words(base | offset(8));
    case 'n11':
      return words(base | offset(11));
    case 'call': {
      const word = target();
      return words(base | ((operands.length > 1 ? value(1, 0, 1) : 0) << 8) | (word & 0xff), 0xf000 | (word >> 8));
    }
    case 'goto': {
      const word = target();
      return words(base | (word & 0xff), 0xf000 | (word >> 8));
    }
    case 'lfsr': {
      const k = evaluate(operands[1], labels, address);
      if (k < 0 || k > 0xfff) throw new Error(`${operands[1]} is out of range for lfsr`);
      return words(base | (value(0, 0, 2) << 4) | (k >> 8), 0xf000 | (k & 0xff));
    }
    case 'movff': {
      const destination = evaluate(operands[1], labels, address);
      if (destination < 0 || destination > 0xfff) throw new Error(`${operands[1]} is out of range for movff`);
      return words(base | value(0, 0, 0xfff), 0xf000 | destination);
    }
    case 's':
      return words(base | (operands.length ? value(0, 0, 1) : 0));
    case 'none':
      return words(base);
  }
}

function words(...values: number[]): number[] {
  return values.flatMap((word) => [word & 0xff, word >> 8]);
}

function evaluate(expression: string, labels: Record<string, number>, here: number): number {
  const part = /^(high|low|upper)\s*\((.*)\)$/.exec(expression);
  if (part) {
    const value = evaluate(part[2], labels, here);
    return { low: value & 0xff, high: (value >> 8) & 0xff, upper: (value >> 16) & 0xff }[part[1] as 'low'];
  }
  let total = 0;
  for (const [, sign, term] of expression.replace(/\s+/g, '').matchAll(/([+-]?)([^+-]+)/g)) {
    let value: number;
    if (term === '$') value = here;
    else if (/^\d/.test(term)) value = Number(term);
    else value = labels[term] ?? NAMES[term];
    if (value === undefined || Number.isNaN(value)) throw new Error(`unknown value ${term}`);
    total += sign === '-' ? -value : value;
  }
  return total;
}
