import { ERASED } from './picHex';

// A small PIC16 assembler for the tests, so they need no Microchip tools. One instruction per line, with optional
// `label:` before it and `; comments` after. `org address` moves on to another address. Operands are numbers (12,
// 0x0c, 0b1100), labels, `$` (this instruction's address), the register and bit names below, w or f as a
// destination, high(x) and low(x), and sums such as `table + 1`.

type Operands = 'fd' | 'f' | 'fb' | 'k8' | 'k11' | 'none';

// Encodings from Table 15-2 of the PIC16F87XA datasheet (DS39582B), with don't-care bits as 0.
const INSTRUCTIONS: Record<string, [number, Operands]> = {
  addwf: [0x0700, 'fd'],
  andwf: [0x0500, 'fd'],
  clrf: [0x0180, 'f'],
  clrw: [0x0100, 'none'],
  comf: [0x0900, 'fd'],
  decf: [0x0300, 'fd'],
  decfsz: [0x0b00, 'fd'],
  incf: [0x0a00, 'fd'],
  incfsz: [0x0f00, 'fd'],
  iorwf: [0x0400, 'fd'],
  movf: [0x0800, 'fd'],
  movwf: [0x0080, 'f'],
  nop: [0x0000, 'none'],
  rlf: [0x0d00, 'fd'],
  rrf: [0x0c00, 'fd'],
  subwf: [0x0200, 'fd'],
  swapf: [0x0e00, 'fd'],
  xorwf: [0x0600, 'fd'],
  bcf: [0x1000, 'fb'],
  bsf: [0x1400, 'fb'],
  btfsc: [0x1800, 'fb'],
  btfss: [0x1c00, 'fb'],
  addlw: [0x3e00, 'k8'],
  andlw: [0x3900, 'k8'],
  call: [0x2000, 'k11'],
  clrwdt: [0x0064, 'none'],
  goto: [0x2800, 'k11'],
  iorlw: [0x3800, 'k8'],
  movlw: [0x3000, 'k8'],
  retfie: [0x0009, 'none'],
  retlw: [0x3400, 'k8'],
  return: [0x0008, 'none'],
  sleep: [0x0063, 'none'],
  sublw: [0x3c00, 'k8'],
  xorlw: [0x3a00, 'k8'],
};

// Register addresses from Table 2-1 and bit numbers from Registers 2-1 (STATUS), 2-3 (INTCON), 2-4, 2-5, 3-1
// (EECON1), 12-1 (CMCON) and 13-1 (CVRCON).
const NAMES: Record<string, number> = {
  w: 0,
  f: 1,
  indf: 0x00,
  tmr0: 0x01,
  pcl: 0x02,
  status: 0x03,
  fsr: 0x04,
  porta: 0x05,
  portb: 0x06,
  portc: 0x07,
  portd: 0x08,
  porte: 0x09,
  pclath: 0x0a,
  intcon: 0x0b,
  pir1: 0x0c,
  pir2: 0x0d,
  tmr1l: 0x0e,
  tmr1h: 0x0f,
  t1con: 0x10,
  tmr2: 0x11,
  t2con: 0x12,
  sspbuf: 0x13,
  sspcon: 0x14,
  ccpr1l: 0x15,
  ccpr1h: 0x16,
  ccp1con: 0x17,
  rcsta: 0x18,
  txreg: 0x19,
  rcreg: 0x1a,
  ccpr2l: 0x1b,
  ccpr2h: 0x1c,
  ccp2con: 0x1d,
  adresh: 0x1e,
  adcon0: 0x1f,
  option_reg: 0x81,
  trisa: 0x85,
  trisb: 0x86,
  trisc: 0x87,
  trisd: 0x88,
  trise: 0x89,
  pie1: 0x8c,
  pie2: 0x8d,
  sspcon2: 0x91,
  pr2: 0x92,
  sspadd: 0x93,
  sspstat: 0x94,
  txsta: 0x98,
  spbrg: 0x99,
  adresl: 0x9e,
  adcon1: 0x9f,
  cmcon: 0x9c,
  cvrcon: 0x9d,
  eedata: 0x10c,
  eeadr: 0x10d,
  eecon1: 0x18c,
  eecon2: 0x18d,
  c: 0,
  dc: 1,
  z: 2,
  pd: 3,
  to: 4,
  rp0: 5,
  rp1: 6,
  irp: 7,
  rbif: 0,
  intf: 1,
  tmr0if: 2,
  rbie: 3,
  inte: 4,
  tmr0ie: 5,
  peie: 6,
  gie: 7,
  tmr1if: 0,
  tmr1ie: 0,
  tmr2if: 1,
  tmr2ie: 1,
  ccp1if: 2,
  ccp1ie: 2,
  sspif: 3,
  txif: 4,
  rcif: 5,
  adif: 6,
  adie: 6,
  ccp2if: 0,
  ccp2ie: 0,
  adon: 0,
  go: 2,
  trmt: 1,
  oerr: 1,
  cren: 4,
  bf: 0,
  sen: 0,
  rsen: 1,
  pen: 2,
  rcen: 3,
  acken: 4,
  ackdt: 5,
  ackstat: 6,
  cis: 3,
  c1inv: 4,
  c2inv: 5,
  c1out: 6,
  c2out: 7,
  cmif: 6,
  cmie: 6,
  cvrr: 5,
  cvroe: 6,
  cvren: 7,
  rd: 0,
  wr: 1,
  wren: 2,
  wrerr: 3,
  eeif: 4,
  eeie: 4,
  eepgd: 7,
  rbpu: 7,
  intedg: 6,
  t0cs: 5,
  t0se: 4,
  psa: 3,
};

interface Line {
  number: number;
  address: number;
  mnemonic: string;
  operands: string[];
}

export interface Assembled {
  /** All of program memory, ERASED where nothing was assembled. */
  words: Uint16Array;
  /** Label addresses, by label in lower case. */
  labels: Record<string, number>;
}

export function assemble(source: string, programWords = 0x2000): Assembled {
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
      continue;
    }
    lines.push({ number: index + 1, address, mnemonic, operands });
    address++;
  }

  const words = new Uint16Array(programWords).fill(ERASED);
  for (const line of lines) {
    try {
      words[line.address] = encode(line, labels);
    } catch (error) {
      throw new Error(`Line ${line.number}: ${(error as Error).message}`);
    }
  }
  return { words, labels };
}

function encode({ address, mnemonic, operands }: Line, labels: Record<string, number>): number {
  const instruction = INSTRUCTIONS[mnemonic];
  if (!instruction) throw new Error(`unknown instruction ${mnemonic}`);
  const [base, kind] = instruction;
  const expected = { fd: [1, 2], f: [1, 1], fb: [2, 2], k8: [1, 1], k11: [1, 1], none: [0, 0] }[kind];
  if (operands.length < expected[0] || operands.length > expected[1]) throw new Error(`wrong operands for ${mnemonic}`);
  const value = (index: number, max: number) => {
    const result = evaluate(operands[index], labels, address);
    if (result < 0 || result > max) throw new Error(`${operands[index]} is out of range for ${mnemonic}`);
    return result;
  };
  // A register operand may be any address in any bank: the instruction keeps its low 7 bits.
  const register = () => value(0, 0x1ff) & 0x7f;
  switch (kind) {
    case 'fd':
      return base | ((operands.length > 1 ? value(1, 1) : 1) << 7) | register();
    case 'f':
      return base | register();
    case 'fb':
      return base | (value(1, 7) << 7) | register();
    case 'k8':
      return base | value(0, 0xff);
    case 'k11':
      return base | (value(0, 0x1fff) & 0x7ff);
    case 'none':
      return base;
  }
}

function evaluate(expression: string, labels: Record<string, number>, here: number): number {
  const half = /^(high|low)\s*\((.*)\)$/.exec(expression);
  if (half) {
    const value = evaluate(half[2], labels, here);
    return half[1] === 'high' ? (value >> 8) & 0xff : value & 0xff;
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
