import { PIC16F84A } from '../chips';
import { PicBoard } from '../picBoard';
import { writePicHex } from '../picHex';
import { assemble } from '../testAssembler';
import type { ComparisonProgram } from './programs';
import { differencesAt, fingerprint, type ComparisonFamily, type PicSnapshot } from './snapshot';

// Programs that run on Enki's PIC16F84A and on the simulator in MPLAB X (roadmap week 52), as the PIC16F877A's do
// (./programs.ts): for what the PIC16F84A does its own way, its data EEPROM. `npm run pic-comparison -- pic16f84a`
// records how each ends in firmware/pic16f84a-comparison/mplab.json. Each ends at the label `done`, with W saved in
// the last byte of RAM (0x4F).

/** HS oscillator; the watchdog timer, the power-up timer and code protection off (Register 6-1 of DS35007). */
const CONFIG_WORD = 0x3ffa;

// Registers from Table 2-1 and EECON1's bits from Register 3-1. The test assembler knows the PIC16F877A's, so the
// programs use these.
const EEDATA = '0x08';
const EEADR = '0x09';
const EECON1 = '0x88';
const EECON2 = '0x89';
const RD = 0;
const WR = 1;
const WREN = 2;
const EEIF = 4;

const REGISTER_NAMES: Record<number, string> = {
  0x01: 'TMR0',
  0x03: 'STATUS',
  0x04: 'FSR',
  0x05: 'PORTA',
  0x06: 'PORTB',
  0x08: 'EEDATA',
  0x09: 'EEADR',
  0x0a: 'PCLATH',
  0x0b: 'INTCON',
  0x81: 'OPTION_REG',
  0x85: 'TRISA',
  0x86: 'TRISB',
  0x88: 'EECON1',
  0x4f: 'W (saved at 0x4F)',
};

/** The data addresses compared when a program ends: the registers above and all 68 bytes of RAM. */
const COMPARED_ADDRESSES = [
  ...Object.keys(REGISTER_NAMES)
    .map(Number)
    .filter((address) => address !== 0x4f),
  ...Array.from({ length: 0x44 }, (_, index) => 0x0c + index),
];

/** Selects bank 1 for `instructions`, then bank 0 again. */
function bank1(...instructions: string[]): string[] {
  return [' bsf status, rp0', ...instructions.map((instruction) => ` ${instruction}`), ' bcf status, rp0'];
}

function program(name: string, ...parts: string[][]): ComparisonProgram {
  return { name, source: [...parts.flat(), 'finish:', ' movwf 0x4f', 'done:', ' goto $'].join('\n') };
}

/** Sets EEADR and EEDATA, the address and byte for a write. */
const eepromByte = (address: number, value: number) => [
  ` movlw ${address}`,
  ` movwf ${EEADR}`,
  ` movlw ${value}`,
  ` movwf ${EEDATA}`,
];
/** Writes 55h and AAh to EECON2 and sets WR, as Example 3-2 does without its GIE, with `beforeWr` before WR. */
const unlock = (beforeWr: string[] = []) => [
  'movlw 0x55',
  `movwf ${EECON2}`,
  'movlw 0xaa',
  `movwf ${EECON2}`,
  ...beforeWr,
  `bsf ${EECON1}, ${WR}`,
];
const EEPROM_WRITE = bank1(`bsf ${EECON1}, ${WREN}`, ...unlock());
const eecon1To = (to: number) => [...bank1(`movf ${EECON1}, w`), ` movwf ${to}`];
const WAIT_FOR_WRITE = ['writing:', ...bank1(`btfsc ${EECON1}, ${WR}`, 'goto writing')];
/** Reads the EEPROM's byte at `address` into `to`, as Example 3-1 does. */
const eepromRead = (address: number, to: number) => [
  ` movlw ${address}`,
  ` movwf ${EEADR}`,
  ...bank1(`bsf ${EECON1}, ${RD}`),
  ` movf ${EEDATA}, w`,
  ` movwf ${to}`,
];
const CLEAR_EEIF = bank1(`bcf ${EECON1}, ${EEIF}`);
const NO_EEIF = 'The datasheet says a write sets EEIF when it ends (Register 3-1). MPLAB X v6.35 never sets it.';

// Section 3.0: the data EEPROM, 64 bytes. A write takes 4 ms in MPLAB X, which runs its programs at 1 µs an
// instruction cycle. Programs that write clear EEIF before they end, as MPLAB X doesn't set it.
export const PIC16F84A_PROGRAMS: ComparisonProgram[] = [
  program(
    'an EEPROM write: WR clears when it ends',
    [...eepromByte(1, 0x5a), ...EEPROM_WRITE, ...eecon1To(0x20)],
    [...WAIT_FOR_WRITE, ...CLEAR_EEIF, ...eecon1To(0x21), ...eepromRead(1, 0x22)],
  ),
  {
    ...program('a write sets EEIF when it ends', eepromByte(2, 0x5b), EEPROM_WRITE, WAIT_FOR_WRITE, eecon1To(0x20)),
    mplabDiffers: NO_EEIF,
  },
  {
    // MPLAB X never interrupts, so the program also ends after counting for longer than the write takes.
    ...program(
      'EEIF interrupts when a write ends',
      [' goto main', ' org 4', ' goto finish', 'main:', ' bsf intcon, 6', ' bsf intcon, gie'],
      [...eepromByte(3, 0x5c), ...EEPROM_WRITE],
      ['count:', ' incfsz 0x20, f', ' goto count', ' incf 0x21, f', ' btfss 0x21, 3', ' goto count'],
    ),
    mplabDiffers: NO_EEIF,
  },
  program(
    'addresses above 63 read as 0, and writes to them are lost',
    [...eepromByte(0x45, 0x77), ...EEPROM_WRITE, ...WAIT_FOR_WRITE, ...CLEAR_EEIF],
    [...eepromRead(0x45, 0x20), ...eepromRead(0x05, 0x21)],
  ),
  program(
    'an instruction between AAh and WR leaves WR set and writes nothing, and RD stays set',
    [...eepromByte(6, 0x22), ...bank1(`bsf ${EECON1}, ${WREN}`, ...unlock(['nop'])), ...eecon1To(0x20)],
    [...eepromRead(6, 0x21), ...eecon1To(0x22)],
  ),
  {
    ...program('WR can’t be set without WREN', eepromByte(7, 0x23), bank1(...unlock()), eecon1To(0x20)),
    mplabDiffers:
      'The datasheet says WR can’t be set unless WREN is (section 3.5). MPLAB X v6.35 sets it, and it stays set.',
  },
  program(
    'the bits of EECON1 the program can write',
    bank1('movlw 0xff', `movwf ${EECON1}`, `movf ${EECON1}, w`),
    [' movwf 0x20'],
    bank1(`clrf ${EECON1}`, `movf ${EECON1}, w`),
    [' movwf 0x21'],
  ),
  program('an erased EEPROM byte reads FFh', eepromRead(0x3e, 0x20)),
];

function assembleProgram(program: ComparisonProgram): { words: Uint16Array; done: number } {
  const { words, labels } = assemble(program.source, PIC16F84A.programWords);
  if (labels.done === undefined) throw new Error(`${program.name} has no done label`);
  return { words, done: labels.done };
}

/** Runs a program on Enki's PIC16F84A, as MPLAB X does at 1 µs an instruction cycle, until it reaches `done`. */
function runOnEnki(program: ComparisonProgram, limit = 100_000): PicSnapshot {
  const { words, done } = assembleProgram(program);
  const { cpu } = new PicBoard({ chip: PIC16F84A, clockHz: 4_000_000 }, { words, config: CONFIG_WORD });
  for (let steps = 0; cpu.pc !== done; steps++) {
    if (steps === limit) throw new Error(`${program.name} didn't reach done in ${limit} instructions`);
    cpu.step();
  }
  return {
    cycles: cpu.cycles / 4,
    memory: COMPARED_ADDRESSES.map((address) => cpu.read(address).toString(16).padStart(2, '0')).join(''),
  };
}

export const PIC16F84A_COMPARISON: ComparisonFamily<ComparisonProgram> = {
  device: 'PIC16F84A',
  recording: 'firmware/pic16f84a-comparison/mplab.json',
  dataBytes: 0x100,
  programs: PIC16F84A_PROGRAMS,
  build(program) {
    const { words, done } = assembleProgram(program);
    return { hex: writePicHex(words, CONFIG_WORD), done, fingerprint: fingerprint(words) };
  },
  runOnEnki,
  compared: (memory) => COMPARED_ADDRESSES.map((address) => memory[address]).join(''),
  differences: (mplab, enki) => differencesAt(COMPARED_ADDRESSES, REGISTER_NAMES, mplab, enki),
};
