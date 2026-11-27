import { fingerprintWith, type ComparisonFamily, type PicSnapshot } from '../../pic/comparison/snapshot';
import { runWithStimulus, stimulusScl } from '../../pic/comparison/stimulus';
import { PIC18F4550 } from '../chips';
import { PIC18F4550_CHANNELS, Pic18Board } from '../pic18Board';
import { emptyProgram, writePic18Hex, type Pic18Program } from '../pic18Hex';
import { assemble } from '../testAssembler';
import { COMPARISON_PROGRAMS, type ComparisonProgram } from './programs';

/**
 * The configuration bytes the programs run with (Table 25-1 of the datasheet): HS oscillator; the watchdog timer,
 * low-voltage programming and PORTB's analog inputs off; stack overflow and underflow resets on.
 */
export const CONFIG = [0x00, 0x0c, 0x1f, 0x1e, 0x00, 0x81, 0x81, 0x00, 0x0f, 0xc0, 0x0f, 0xe0, 0x0f, 0x40];

function addresses(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/** The core registers compared, besides all of RAM. The peripherals' registers come when they're simulated. */
const REGISTER_NAMES: Record<number, string> = {
  0xfff: 'TOSU',
  0xffe: 'TOSH',
  0xffd: 'TOSL',
  0xffc: 'STKPTR',
  0xffb: 'PCLATU',
  0xffa: 'PCLATH',
  0xff8: 'TBLPTRU',
  0xff7: 'TBLPTRH',
  0xff6: 'TBLPTRL',
  0xff5: 'TABLAT',
  0xff4: 'PRODH',
  0xff3: 'PRODL',
  0xff2: 'INTCON',
  0xff1: 'INTCON2',
  0xff0: 'INTCON3',
  0xfea: 'FSR0H',
  0xfe9: 'FSR0L',
  0xfe8: 'WREG',
  0xfe2: 'FSR1H',
  0xfe1: 'FSR1L',
  0xfe0: 'BSR',
  0xfda: 'FSR2H',
  0xfd9: 'FSR2L',
  0xfd8: 'STATUS',
  0xfd1: 'WDTCON',
  0xfd0: 'RCON',
  0xfb5: 'CVRCON',
  0xfb4: 'CMCON',
  0xfa9: 'EEADR',
  0xfa8: 'EEDATA',
  0xfa6: 'EECON1',
  0xfa2: 'IPR2',
  0xfa1: 'PIR2',
  0xfa0: 'PIE2',
  0xf9f: 'IPR1',
  0xf9e: 'PIR1',
  0xf9d: 'PIE1',
};

/** The data addresses compared when a program ends: all of RAM (banks 0 to 7) and the core registers. */
export const COMPARED_ADDRESSES = [...addresses(0x000, 0x7ff), ...Object.keys(REGISTER_NAMES).map(Number)];

function assembleProgram(program: ComparisonProgram): { program: Pic18Program; done: number } {
  const { bytes, labels } = assemble(program.source);
  if (labels.done === undefined) throw new Error(`${program.name} has no done label`);
  const assembled = emptyProgram(PIC18F4550);
  assembled.bytes.set(bytes);
  assembled.config.set(CONFIG);
  for (const [index, value] of Object.entries(program.config ?? {})) assembled.config[Number(index)] = value;
  return { program: assembled, done: labels.done };
}

/** Runs a program on Enki's simulator, with its peripherals, until it reaches `done`. */
function runOnEnki(program: ComparisonProgram, limit = 100_000): PicSnapshot {
  const { program: assembled, done } = assembleProgram(program);
  // The clock only matters to the watchdog, which CONFIG turns off, and the A/D's RC clock, which no program uses.
  const board = new Pic18Board(4_000_000, assembled);
  // MPLAB X's simulator has nothing on RX.
  board.unplugSerial();
  runWithStimulus(board, program.stimulus ?? [], done, limit, program.name);
  const { cpu } = board;
  return {
    cycles: cpu.cycles / 4,
    memory: COMPARED_ADDRESSES.map((address) => cpu.peek(address).toString(16).padStart(2, '0')).join(''),
  };
}

/** What differs between how a program ended in MPLAB X and in Enki, one line per difference. */
function differences(mplab: PicSnapshot, enki: PicSnapshot): string[] {
  const found: string[] = [];
  if (mplab.cycles !== enki.cycles) found.push(`cycles: MPLAB X ${mplab.cycles}, Enki ${enki.cycles}`);
  COMPARED_ADDRESSES.forEach((address, index) => {
    const [inMplab, inEnki] = [mplab, enki].map((snapshot) => snapshot.memory.slice(index * 2, index * 2 + 2));
    if (inMplab === inEnki) return;
    const name = REGISTER_NAMES[address] ?? `0x${address.toString(16).padStart(3, '0')}`;
    found.push(`${name}: MPLAB X 0x${inMplab}, Enki 0x${inEnki}`);
  });
  return found;
}

export const PIC18_COMPARISON: ComparisonFamily<ComparisonProgram> = {
  device: 'PIC18F4550',
  recording: 'firmware/pic18-comparison/mplab.json',
  dataBytes: 0x1000,
  programs: COMPARISON_PROGRAMS,
  build(program) {
    const { program: assembled, done } = assembleProgram(program);
    // The fingerprint covers the configuration bytes too, as a word each after program memory.
    const words = Uint16Array.from({ length: assembled.bytes.length / 2 }, (_, index) =>
      assembled.bytes[index * 2] | (assembled.bytes[index * 2 + 1] << 8),
    );
    const { stimulus } = program;
    return {
      hex: writePic18Hex(assembled, PIC18F4550),
      done,
      fingerprint: fingerprintWith(Uint16Array.from([...words, ...assembled.config]), stimulus),
      ...(stimulus && { stimulus: stimulusScl('PIC18F4550', stimulus, PIC18F4550_CHANNELS) }),
    };
  },
  runOnEnki,
  compared: (memory) => COMPARED_ADDRESSES.map((address) => memory[address]).join(''),
  differences,
};
