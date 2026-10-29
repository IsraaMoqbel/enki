import type { Board, I2cDevice } from '../sim/board';
import { Hd44780 } from './hd44780';
import type { PartType } from './types';

// How the backpack's PCF8574 outputs connect to the LCD: P0 RS, P1 RW, P2 E, P3 backlight, P4–P7 D4–D7.
const RS = 0x01;
const RW = 0x02;
const E = 0x04;
const BACKLIGHT = 0x08;
const DATA = 0xf0;

/** The PCF8574 I/O expander on I2C LCD backpacks. Each byte written sets its 8 outputs, which drive the LCD's pins. */
class LcdBackpack implements I2cDevice {
  readonly lcd = new Hd44780();
  private outputs = 0;

  get backlight(): boolean {
    return (this.outputs & BACKLIGHT) !== 0;
  }

  connect(): boolean {
    return true;
  }

  write(byte: number): boolean {
    const enableFell = (this.outputs & E) !== 0 && (byte & E) === 0;
    if (enableFell && !(this.outputs & RW)) this.lcd.latch((this.outputs & RS) !== 0, this.outputs & DATA);
    this.outputs = byte;
    return true;
  }

  read(): number {
    return this.outputs;
  }

  stop(): void {}
}

// Like the real module, an LCD keeps its memory when it's reconnected during a run (say, to another address).
// Keyed by board, so each new run starts with fresh LCDs.
const backpacks = new WeakMap<Board, Map<string, LcdBackpack>>();

function backpackFor(board: Board, partId: string): LcdBackpack {
  const onBoard = backpacks.get(board) ?? new Map<string, LcdBackpack>();
  backpacks.set(board, onBoard);
  const backpack = onBoard.get(partId) ?? new LcdBackpack();
  onBoard.set(partId, backpack);
  return backpack;
}

export const lcd: PartType = {
  kind: 'lcd',
  name: 'LCD 16×2 (I2C)',
  baseName: 'lcd',
  wiring: 'I2C backpack on the board’s SDA and SCL pins. Use LiquidCrystal_I2C lcd(address, 16, 2).',
  pins: [],
  variants: [
    { id: '0x27', name: 'Address 0x27' },
    { id: '0x3F', name: 'Address 0x3F' },
  ],
  connect(board, part) {
    const backpack = backpackFor(board, part.id);
    const remove = board.addI2cDevice(Number(part.variant ?? '0x27'), backpack);
    return { read: () => backpack.lcd.screen(backpack.backlight), disconnect: remove };
  },
};
