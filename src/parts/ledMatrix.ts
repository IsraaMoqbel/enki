import { digitalPin } from './basic';
import { Max7219 } from './max7219';
import type { PartType } from './types';

/** The pins of an 8×8 LED matrix module, in the order its header has them after VCC and GND. */
export const MATRIX_PINS = ['din', 'cs', 'clk'];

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
  connect(board, part) {
    const { din, cs, clk } = part.pins;
    const chip = new Max7219();
    const stopClock = board.watch(clk, (level) => level === 'high' && chip.shift(board.isHigh(din)));
    const stopLoad = board.watch(cs, (level) => level === 'high' && chip.load());
    return {
      read: () => chip.dots(),
      disconnect() {
        stopClock();
        stopLoad();
      },
    };
  },
};
