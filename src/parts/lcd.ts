import type { Board, I2cDevice } from '../sim/board';
import { digitalPin } from './basic';
import { Hd44780 } from './hd44780';
import type { PartConfig, PartType } from './types';

// How the backpack's PCF8574 outputs connect to the LCD: P0 RS, P1 RW, P2 E, P3 backlight, P4–P7 D4–D7.
const RS = 0x01;
const RW = 0x02;
const E = 0x04;
const BACKLIGHT = 0x08;
const DATA = 0xf0;

/** The variant of an LCD wired straight to 6 board pins, without an I2C backpack. */
export const PIN_WIRING = 'pins';
/** The LCD's data pins D4–D7, used in 4-bit mode; D0–D3 stay unconnected. */
const DATA_PINS = ['d4', 'd5', 'd6', 'd7'];

/** Whether an LCD is wired to the board's pins (RS, E, D4–D7) rather than through an I2C backpack. */
export const wiredToPins = (part: PartConfig) => part.kind === 'lcd' && part.variant === PIN_WIRING;

/** Whether a part connects through the board's I2C pins (SDA and SCL). */
export const usesI2c = (part: PartConfig) => part.kind === 'lcd' && part.variant !== PIN_WIRING;

/** The PCF8574 I/O expander on I2C LCD backpacks. Each byte written sets its 8 outputs, which drive the LCD's pins. */
class LcdBackpack implements I2cDevice {
  private readonly lcd: Hd44780;
  private outputs = 0;

  constructor(lcd: Hd44780) {
    this.lcd = lcd;
  }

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

/** An LCD module and the backpack it has if it's wired through I2C. */
interface LcdModule {
  lcd: Hd44780;
  backpack: LcdBackpack;
}

// Like the real module, an LCD keeps its memory when it's reconnected during a run (say, to another address).
// Keyed by board, so each new run starts with fresh LCDs.
const modules = new WeakMap<Board, Map<string, LcdModule>>();

function moduleFor(board: Board, partId: string): LcdModule {
  const onBoard = modules.get(board) ?? new Map<string, LcdModule>();
  modules.set(board, onBoard);
  const lcd = new Hd44780();
  const module = onBoard.get(partId) ?? { lcd, backpack: new LcdBackpack(lcd) };
  onBoard.set(partId, module);
  return module;
}

/** Passes what the board's pins hold to the LCD each time its E pin falls. RW is wired to GND, so it only writes. */
function watchPins(board: Board, part: PartConfig, lcd: Hd44780): () => void {
  const { rs, e } = part.pins;
  const high = (pin: string) => board.level(pin) === 'high';
  let enable = high(e);
  return board.watch(e, (level) => {
    const fell = enable && level !== 'high';
    enable = level === 'high';
    if (!fell) return;
    const data = DATA_PINS.reduce((byte, id, bit) => (high(part.pins[id]) ? byte | (0x10 << bit) : byte), 0);
    lcd.latch(high(rs), data);
  });
}

export const lcd: PartType = {
  kind: 'lcd',
  name: 'LCD 16×2',
  baseName: 'lcd',
  wiring:
    'I2C backpack on the board’s SDA and SCL pins. Use LiquidCrystal_I2C lcd(address, 16, 2); on the Pico, ' +
    'LCD(I2C(0), address) from Enki’s lcd module.',
  pins: [
    { id: 'rs', label: 'RS', fits: digitalPin, variants: [PIN_WIRING] },
    { id: 'e', label: 'E', fits: digitalPin, variants: [PIN_WIRING] },
    ...DATA_PINS.map((id) => ({ id, label: id.toUpperCase(), fits: digitalPin, variants: [PIN_WIRING] })),
  ],
  variants: [
    { id: '0x27', name: 'I2C backpack at 0x27' },
    { id: '0x3F', name: 'I2C backpack at 0x3F' },
    {
      id: PIN_WIRING,
      name: 'Wired to 6 pins',
      wiring:
        'RS, E and D4–D7 → pins; RW → GND, and V0 → a 10 kΩ knob for contrast. Use LiquidCrystal lcd(rs, e, d4, d5, d6, ' +
        'd7); on a PIC, lcd_init_pins with the same pins; on the Pico, LCD(rs=…, e=…, d4=…, d5=…, d6=…, d7=…).',
    },
  ],
  connect(board, part) {
    const { lcd, backpack } = moduleFor(board, part.id);
    if (wiredToPins(part)) {
      // Its backlight is wired to 5 V.
      return { read: () => lcd.screen(true), disconnect: watchPins(board, part, lcd) };
    }
    const remove = board.addI2cDevice(Number(part.variant ?? '0x27'), backpack);
    return { read: () => lcd.screen(backpack.backlight), disconnect: remove };
  },
};
