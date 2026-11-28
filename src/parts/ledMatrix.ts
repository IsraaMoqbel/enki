import { digitalPin } from './basic';
import { Max7219 } from './max7219';
import type { PartConfig, PartType } from './types';

/** The pins of an 8×8 LED matrix module, in the order its header has them after VCC and GND. */
export const MATRIX_PINS = ['din', 'cs', 'clk'];

/** How many modules a matrix has in its row: its variant, 1 to 4. */
export function matrixModules(part: Pick<PartConfig, 'variant'>): number {
  const modules = Number(part.variant);
  return Number.isInteger(modules) && modules >= 1 && modules <= 4 ? modules : 1;
}

const CHAINED =
  'DIN, CS and CLK → pins, on the left module; each module’s DOUT feeds the next one’s DIN, as on a 4-in-1 board. ' +
  'Columns count along the modules from the left, 8 to each. LedControl numbers them from 0, the one wired to the board.';

export const ledMatrix: PartType = {
  kind: 'ledMatrix',
  name: 'LED matrix (8×8, MAX7219)',
  baseName: 'matrix',
  wiring:
    'DIN, CS and CLK → pins. Each word sent is a register and its value: rows 1 to 8, the top bit the left dot. ' +
    'Any pins work with shiftOut or LedControl; SPI.transfer sends on MOSI to DIN and SCK to CLK (11 and 13 on the ' +
    'Uno).',
  pins: [
    { id: 'din', label: 'DIN', fits: digitalPin },
    { id: 'cs', label: 'CS', fits: digitalPin },
    { id: 'clk', label: 'CLK', fits: digitalPin },
  ],
  variants: [
    { id: '1', name: 'One module' },
    { id: '2', name: 'Two modules in a row', wiring: CHAINED },
    { id: '3', name: 'Three modules in a row', wiring: CHAINED },
    { id: '4', name: 'Four modules in a row (a 4-in-1 board)', wiring: CHAINED },
  ],
  connect(board, part) {
    const { din, cs, clk } = part.pins;
    const chips = Array.from({ length: matrixModules(part) }, () => new Max7219());
    const stopClock = board.watch(clk, (level) => {
      if (level !== 'high') return;
      // Each module's DOUT is the next one's DIN.
      let bit = board.isHigh(din);
      for (const chip of chips) bit = chip.shift(bit);
    });
    const stopLoad = board.watch(cs, (level) => level === 'high' && chips.forEach((chip) => chip.load()));
    return {
      // Each module's 64 dots, from module 0 on the left.
      read: () => chips.flatMap((chip) => chip.dots()),
      disconnect() {
        stopClock();
        stopLoad();
      },
    };
  },
};
